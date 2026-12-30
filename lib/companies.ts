// Companies: the people of one customer together, as in Intercom but simpler.
// A company is made from the domain of a mail address, unless everyone can
// get an address there (lib/sender-domain.ts) or it is ours. What is known of
// it comes from its website (lib/company-info.ts), from an import or an AI
// client (saveCompanies), and from colleagues. All three can come again at any
// time, so each field remembers who filled it: what a person typed stays.
import { and, db, desc, eq, inArray, isNull, ne, sql, type SQL } from "void/db"
import type * as z from "zod"
import { companies, companyDomains, contacts, conversations, mailboxes, type CompanySources } from "../db/schema.ts"
import { accessError, notFound } from "./errors.ts"
import { plainAddress } from "./mail/threading.ts"
import type { Caller } from "./roles.ts"
import type { CompanyFields, CompanyInput, CompanyList } from "./schemas.ts"
import { companyDomain, domainAndParents, isMachine, typedDomain } from "./sender-domain.ts"

export type Company = typeof companies.$inferSelect
export type Facts = Partial<Record<keyof CompanySources, string>>
const rank = { website: 1, import: 2, person: 3 }

/** What changes when these facts come in from there; null when nothing does. */
export const fill = (company: Pick<Company, keyof CompanySources | "sources" | "domain">, facts: Facts, from: keyof typeof rank) => {
  const set: Facts = {}
  const sources: CompanySources = { ...company.sources }
  for (const [name, given] of Object.entries(facts) as [keyof CompanySources, string][]) {
    const value = given.trim()
    if (from === "person") {
      // The form sends every field: only what they changed is theirs. Emptied, it may be filled again.
      if (value === company[name]) continue
      set[name] = name === "name" && !value ? company.domain : value
      if (value) sources[name] = from
      else delete sources[name]
    } else if (value && rank[sources[name] ?? "website"] <= rank[from] && (value !== company[name] || sources[name] !== from)) {
      set[name] = value
      sources[name] = from
    }
  }
  return Object.keys(set).length ? { ...set, sources } : null
}

const domainOf = sql`substr(${contacts.email}, instr(${contacts.email}, '@') + 1)`
const inList = (column: SQL | typeof companyDomains.domain, values: string[]) => sql<boolean>`${column} IN (SELECT value FROM json_each(${JSON.stringify(values)}))`

/** People already here join the company just made for their domain. */
const adopt = (domains: string[]) =>
  db
    .update(contacts)
    .set({ companyId: sql`(SELECT d.company_id FROM company_domains d WHERE d.domain = ${domainOf})`, companyChecked: true })
    .where(and(isNull(contacts.companyId), eq(contacts.spam, false), inList(domainOf, domains)))

const isOurs = async (domain: string) => (await db.select({ address: mailboxes.address, inbound: mailboxes.inboundAddress }).from(mailboxes)).some((m) => [m.address, m.inbound].some((a) => a.split("@")[1] === domain))

/** Puts someone with their company, which is made when it isn't there. Once per person, and not for a blocked sender. */
export const linkContact = async (contact: Pick<typeof contacts.$inferSelect, "id" | "email" | "spam" | "companyChecked">) => {
  if (contact.companyChecked || contact.spam) return
  const domain = companyDomain(contact.email)
  let companyId: string | null = null
  if (domain && !(await isOurs(domain))) {
    const names = domainAndParents(domain)
    const known = async () => (await db.select().from(companyDomains).where(inArray(companyDomains.domain, names.length ? names : [domain]))).sort((a, b) => b.domain.length - a.domain.length)[0]
    let found = await known()
    if (!found && names.length && !isMachine(contact.email)) {
      await db.batch([
        db.insert(companies).values({ domain, name: domain }).onConflictDoNothing(),
        db.insert(companyDomains).select(db.select({ domain: companies.domain, companyId: companies.id }).from(companies).where(eq(companies.domain, domain))).onConflictDoNothing(),
      ])
      found = await known()
    }
    companyId = found?.companyId ?? null
  }
  await db.update(contacts).set({ companyId, companyChecked: true }).where(and(eq(contacts.id, contact.id), eq(contacts.companyChecked, false)))
}

/** Those who were here before there were companies, and those it went wrong for. For the cron. */
export const linkWaiting = async (most = 100) => {
  const waiting = await db.select().from(contacts).where(and(eq(contacts.companyChecked, false), eq(contacts.spam, false))).limit(most)
  for (const contact of waiting) await linkContact(contact)
  return waiting.length
}

const pageSize = 50
// Written out: in a query of one table Drizzle leaves the table's name off, and "id" is then the inner one's.
const people = sql<number>`(SELECT count(*) FROM contacts p WHERE p.company_id = companies.id)`
const lastAt = sql<number | null>`(SELECT max(c.last_message_at) FROM conversations c JOIN contacts p ON p.id = c.contact_id WHERE p.company_id = companies.id AND c.status <> 'spam')`
const open = sql<number>`(SELECT count(*) FROM conversations c JOIN contacts p ON p.id = c.contact_id WHERE p.company_id = companies.id AND (c.status = 'open' OR (c.status = 'snoozed' AND c.snoozed_until <= ${sql.raw("unixepoch() * 1000")})))`

/** Who we last had contact with first, then by name. */
export const listCompanies = async (_m: Caller, { q, page }: z.output<typeof CompanyList>) => {
  const pattern = q ? `%${q.replace(/[\\%_]/g, "\\$&")}%` : null
  const like = (column: unknown) => sql`${column} LIKE ${pattern} ESCAPE '\\'`
  const rows = await db
    .select({ id: companies.id, name: companies.name, domain: companies.domain, city: companies.city, industry: companies.industry, customerNumber: companies.customerNumber, people, open, lastAt })
    .from(companies)
    .where(pattern ? sql`(${like(companies.name)} OR ${like(companies.city)} OR ${companies.customerNumber} = ${q} OR EXISTS (SELECT 1 FROM company_domains d WHERE d.company_id = companies.id AND ${like(sql`d.domain`)}))` : undefined)
    .orderBy(sql`${lastAt} DESC NULLS LAST`, sql`${companies.name} COLLATE NOCASE`, companies.id)
    .limit(pageSize + 1)
    .offset((page - 1) * pageSize)
  return { items: rows.slice(0, pageSize), more: rows.length > pageSize }
}

const byId = async (id: string) => {
  const [row] = await db.select().from(companies).where(eq(companies.id, id))
  if (!row) throw notFound("No such company")
  return row
}

export const getCompany = async (_m: Caller, id: string) => {
  const c = await byId(id)
  const [domains, members, recent, [count]] = await db.batch([
    db.select({ domain: companyDomains.domain }).from(companyDomains).where(eq(companyDomains.companyId, id)).orderBy(companyDomains.domain),
    db.select({ id: contacts.id, name: contacts.name, email: contacts.email }).from(contacts).where(eq(contacts.companyId, id)).orderBy(sql`coalesce(${contacts.name}, ${contacts.email}) COLLATE NOCASE`).limit(200),
    db
      .select({ id: conversations.id, subject: conversations.subject, status: conversations.status, at: conversations.lastMessageAt, name: contacts.name, email: contacts.email })
      .from(conversations)
      .innerJoin(contacts, eq(contacts.id, conversations.contactId))
      .where(and(eq(contacts.companyId, id), ne(conversations.status, "spam")))
      .orderBy(desc(conversations.lastMessageAt))
      .limit(15),
    db.select({ people, open }).from(companies).where(eq(companies.id, id)),
  ])
  const { sources, lookedUpAt, createdAt, ...fields } = c
  return {
    ...fields,
    /** Which fields an import or a person filled, so the page can say so. */
    imported: Object.values(sources).includes("import"),
    lookedUpAt: lookedUpAt?.getTime() ?? null,
    since: createdAt.getTime(),
    domains: domains.map((d) => d.domain),
    people: members.map((p) => ({ id: p.id, name: p.name, email: plainAddress(p.email) })),
    peopleCount: count!.people,
    open: count!.open,
    conversations: recent.map((r) => ({ id: r.id, subject: r.subject, status: r.status, at: r.at.getTime(), who: r.name ?? plainAddress(r.email) })),
  }
}

export const companyName = async (_m: Caller, id: string) => (await db.select({ name: companies.name }).from(companies).where(eq(companies.id, id)))[0]?.name ?? null

/** For the side panel of a conversation. */
export const companyOf = async (contactId: string) => {
  const [row] = await db
    .select({ id: companies.id, name: companies.name, domain: companies.domain, description: companies.description, industry: companies.industry, city: companies.city, customerNumber: companies.customerNumber, people, open })
    .from(companies)
    .innerJoin(contacts, eq(contacts.companyId, companies.id))
    .where(eq(contacts.id, contactId))
  return row ?? null
}

const given = (text: string) => {
  const domain = typedDomain(text)
  if (!domain) throw accessError(400, "Not a company's domain.", "COMPANY_DOMAIN")
  return domain
}
const claim = (domain: string, companyId: string) => db.insert(companyDomains).values({ domain, companyId }).onConflictDoUpdate({ target: companyDomains.domain, set: { companyId } })
const holder = async (domain: string) => (await db.select({ id: companyDomains.companyId }).from(companyDomains).where(eq(companyDomains.domain, domain)))[0]?.id ?? null

export const createCompany = async (_m: Caller, input: z.output<typeof CompanyInput>) => {
  const domain = given(input.domain)
  if (await isOurs(domain)) throw accessError(400, "Our own domain.", "COMPANY_DOMAIN")
  if (await holder(domain)) throw accessError(409, "There is a company with this domain already.", "COMPANY_EXISTS")
  const id = crypto.randomUUID()
  await db.batch([db.insert(companies).values({ id, domain, name: input.name || domain, sources: input.name ? { name: "person" } : {} }), claim(domain, id), adopt([domain])])
  return id
}

export const updateCompany = async (_m: Caller, id: string, input: z.output<typeof CompanyFields>) => {
  const set = fill(await byId(id), input, "person")
  if (set) await db.update(companies).set(set).where(eq(companies.id, id))
}

/** What the website or the AI said, on top of what is there now. */
export const fillFromWebsite = async (id: string, facts: Facts, lookup: NonNullable<Company["lookup"]>) => {
  const [company] = await db.select().from(companies).where(eq(companies.id, id))
  if (company) await db.update(companies).set({ ...fill(company, facts, "website"), lookup, lookedUpAt: new Date() }).where(eq(companies.id, id))
}

/** One more mail domain. When another company has it, that one goes into this one: they were the same. */
export const addDomain = async (_m: Caller, id: string, text: string) => {
  const domain = given(text)
  const company = await byId(id)
  if (await isOurs(domain)) throw accessError(400, "Our own domain.", "COMPANY_DOMAIN")
  const other = await holder(domain)
  if (other === id) return
  if (!other) return void (await db.batch([claim(domain, id), adopt([domain])]))
  const from = await byId(other)
  const facts: Facts = {}
  const sources: CompanySources = { ...company.sources }
  for (const name of Object.keys(from.sources) as (keyof CompanySources)[]) {
    if (rank[from.sources[name]!] <= (sources[name] ? rank[sources[name]] : 0)) continue
    facts[name] = from[name]
    sources[name] = from.sources[name]!
  }
  await db.batch([
    db.update(contacts).set({ companyId: id }).where(eq(contacts.companyId, other)),
    db.update(companyDomains).set({ companyId: id }).where(eq(companyDomains.companyId, other)),
    db.update(companies).set({ ...facts, sources }).where(eq(companies.id, id)),
    db.delete(companies).where(eq(companies.id, other)),
  ])
}

/** Someone the domain doesn't tell of, such as an owner who writes from Gmail. */
export const addPerson = async (_m: Caller, id: string, email: string) => {
  await byId(id)
  const changed = await db.update(contacts).set({ companyId: id, companyChecked: true }).where(eq(contacts.email, email)).returning({ id: contacts.id })
  if (!changed.length) throw accessError(404, "Nobody with this address has mailed with us.", "NO_SUCH_PERSON")
}

export const removePerson = async (_m: Caller, id: string, contactId: string) => {
  const changed = await db.update(contacts).set({ companyId: null, companyChecked: true }).where(and(eq(contacts.id, contactId), eq(contacts.companyId, id))).returning({ id: contacts.id })
  if (!changed.length) throw notFound("No such person in this company")
}

/** Its people and their mail stay. Its domains stay known as no company's, so the next mail doesn't make it again. */
export const deleteCompany = async (_m: Caller, id: string) => {
  await db.batch([
    db.update(contacts).set({ companyId: null, companyChecked: true }).where(eq(contacts.companyId, id)),
    db.update(companyDomains).set({ companyId: null }).where(eq(companyDomains.companyId, id)),
    db.delete(companies).where(eq(companies.id, id)),
  ])
}

export interface CompanyRow {
  domain: string
  facts: Facts
}
/**
 * Companies from another system: new ones are made, known ones brought up to
 * date, and what a colleague typed or deleted here stays that way. The same
 * list again changes nothing.
 */
export const saveCompanies = async (_m: Caller, rows: CompanyRow[]) => {
  const result = { created: 0, updated: 0, unchanged: 0, skipped: 0 }
  const ours = new Set((await db.select({ address: mailboxes.address, inbound: mailboxes.inboundAddress }).from(mailboxes)).flatMap((m) => [m.address.split("@")[1]!, m.inbound.split("@")[1]!]))
  // One parameter and one query for any number: D1 takes 100 of the first and 1000 of the second.
  for (let i = 0; i < rows.length; i += 400) {
    const part = rows.slice(i, i + 400)
    const known = new Map(
      (await db.select({ domain: companyDomains.domain, company: companies }).from(companyDomains).leftJoin(companies, eq(companies.id, companyDomains.companyId)).where(inList(companyDomains.domain, part.map((r) => r.domain)))).map((r) => [r.domain, r.company] as const),
    )
    const write = new Map<string, Record<string, unknown>>()
    const made: string[] = []
    for (const { domain, facts } of part) {
      const company = known.get(domain)
      if (company === null || ours.has(domain)) {
        result.skipped++
        continue
      }
      const base: Company = company ?? { id: crypto.randomUUID(), domain, name: domain, description: "", industry: "", phone: "", city: "", country: "", customerNumber: "", sources: {}, lookup: null, lookedUpAt: null, createdAt: new Date() }
      const set = fill(base, facts, "import")
      if (company && !set) {
        result.unchanged++
        continue
      }
      const next = { ...base, ...set }
      known.set(domain, next)
      if (!company) made.push(domain)
      result[company ? "updated" : "created"]++
      write.set(next.id, { ...next, sources: JSON.stringify(next.sources), lookedUpAt: next.lookedUpAt?.getTime() ?? null, createdAt: next.createdAt.getTime() })
    }
    if (!write.size) continue
    const list = JSON.stringify([...write.values()])
    const of = (names: string[]) => sql.join(names.map((name) => sql.raw(`value ->> '$.${name}'`)), sql`, `)
    // Every column, in the table's order; reading the website is not the import's.
    const columns: (keyof Company)[] = ["id", "domain", "name", "description", "industry", "phone", "city", "country", "customerNumber", "sources", "lookup", "lookedUpAt", "createdAt"]
    const changed = Object.fromEntries(columns.filter((c) => !["id", "domain", "lookup", "lookedUpAt", "createdAt"].includes(c)).map((c) => [c, sql.raw(`excluded.${companies[c].name}`)]))
    // "WHERE true": without it SQLite takes ON CONFLICT for a join.
    await db.batch([
      db.insert(companies).select(sql`SELECT ${of(columns)} FROM json_each(${list}) WHERE true`).onConflictDoUpdate({ target: companies.id, set: changed }),
      db.insert(companyDomains).select(sql`SELECT ${of(["domain", "id"])} FROM json_each(${list}) WHERE true`).onConflictDoNothing(),
      adopt(made),
    ])
  }
  return result
}
