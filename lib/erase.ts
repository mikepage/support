// Removing one customer's data for good, when they ask for it (GDPR). By
// address: their conversations with everything in them, and in other people's
// conversations the mail from and to them. What stays is a line that it
// happened, with the address as a hash, so an import doesn't bring it back.
import { and, db, desc, eq, ne, or, sql, type SQL } from "void/db"
import { storage } from "void/storage"
import type { SQLiteColumn } from "void/schema-d1"
import { attachments, companies, companyDomains, contacts, conversations, conversationTags, erasures, mailboxes, merges, messages, notifications, ruleRuns, writers } from "../db/schema.ts"
import { accessError, notFound } from "./errors.ts"
import { previewOf } from "./mail/format.ts"
import type { Caller } from "./roles.ts"

/** One parameter for any number of values: D1 takes 100 per query. */
const oneOf = (column: SQLiteColumn, values: string[]): SQL<boolean> => sql`${column} IN (SELECT value FROM json_each(${JSON.stringify(values)}))`
const unique = <T>(values: T[]) => [...new Set(values)]
/** R2 deletes 1000 at a time. */
const deleteFiles = async (keys: string[]) => {
  for (let i = 0; i < keys.length; i += 1000) await storage.delete(keys.slice(i, i + 1000))
}

const hashOf = async (email: string) => [...new Uint8Array(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(email)))].map((b) => b.toString(16).padStart(2, "0")).join("")

const listed = (column: SQLiteColumn, email: string) => sql<boolean>`EXISTS (SELECT 1 FROM json_each(${column}) WHERE value = ${email})`
const without = (column: SQLiteColumn, email: string) => sql`(SELECT json_group_array(value) FROM json_each(${column}) WHERE value <> ${email})`

/** Ours, or a colleague's: too much would go. */
const refuseOurs = async (email: string) => {
  const mailbox = await db.$count(mailboxes, or(eq(mailboxes.address, email), eq(mailboxes.inboundAddress, email)))
  const user = await db.get<{ n: number }>(sql`SELECT count(*) AS n FROM user WHERE lower(email) = ${email}`)
  if (mailbox || user?.n) throw accessError(400, "This is an address of ours, not a customer's.", "NOT_A_CUSTOMER")
}

/** All there is of this address. */
const collect = async (email: string) => {
  const [contact] = await db.select({ id: contacts.id, name: contacts.name, companyId: contacts.companyId }).from(contacts).where(eq(contacts.email, email))
  const own = contact ? (await db.select({ id: conversations.id }).from(conversations).where(eq(conversations.contactId, contact.id))).map((c) => c.id) : []
  const theirs = await db
    .select({ id: messages.id, conversationId: messages.conversationId, bodyKey: messages.bodyKey })
    .from(messages)
    .where(or(oneOf(messages.conversationId, own), eq(messages.fromEmail, email), eq(messages.replyTo, email), eq(messages.toEmail, email)))
  // A mail of theirs that was sent on to someone goes too: it holds the same text and files.
  const forwards = await db.select({ id: messages.id, conversationId: messages.conversationId, bodyKey: messages.bodyKey }).from(messages).where(oneOf(messages.forwardOf, theirs.map((m) => m.id)))
  const gone = [...new Map([...theirs, ...forwards].map((m) => [m.id, m])).values()]
  const ids = gone.map((m) => m.id)
  const files = await db.select({ key: attachments.key }).from(attachments).where(oneOf(attachments.messageId, ids))
  const inCopy = await db.select({ id: messages.id, conversationId: messages.conversationId }).from(messages).where(or(listed(messages.cc, email), listed(messages.bcc, email)))
  const mine = new Set(own)
  const others = unique([...gone, ...inCopy].map((m) => m.conversationId)).filter((id) => !mine.has(id))
  return { contact, own, gone, ids, keys: unique(files.map((f) => f.key)), others }
}

/** Mail of others that names the address in its text, such as an answer with the old mail under it. Nobody can cut that out by itself. */
const namedIn = async (email: string, ids: string[]) => {
  const rows = await db
    .select({ id: messages.id })
    .from(messages)
    .where(and(sql`instr(lower(${messages.text} || ' ' || coalesce(${messages.html}, '')), ${email}) > 0`, sql`NOT ${oneOf(messages.id, ids)}`))
  return rows.length
}

/** The company nobody else is in: a small one's name or phone number is often the person's own. */
const companyLeft = async (contact: { id: string; companyId: string | null } | undefined) => {
  if (!contact?.companyId || (await db.$count(contacts, and(eq(contacts.companyId, contact.companyId), ne(contacts.id, contact.id))))) return null
  const [company] = await db.select({ id: companies.id, name: companies.name }).from(companies).where(eq(companies.id, contact.companyId))
  return company ?? null
}

/** What erase() would remove. */
export const findCustomer = async (_m: Caller, email: string) => {
  await refuseOurs(email)
  const { contact, own, ids, keys, others } = await collect(email)
  return { found: Boolean(contact) || ids.length > 0 || others.length > 0, name: contact?.name ?? null, conversations: own.length, messages: ids.length, files: keys.length, others: others.length, company: (await companyLeft(contact))?.name ?? null, named: await namedIn(email, ids) }
}
export type Found = Awaited<ReturnType<typeof findCustomer>>

/** Can't be undone. When it fails halfway, doing it again finishes it. */
export const erase = async (m: Caller, email: string) => {
  await refuseOurs(email)
  const { contact, own, gone, ids, keys, others } = await collect(email)
  if (!contact && !ids.length && !others.length) throw notFound("No such customer")

  const company = await companyLeft(contact)

  // Files first: once the rows are gone, nobody knows of them. Not those that a mail that stays has too (a mail sent on shares its files).
  const shared = new Set((await db.select({ key: attachments.key }).from(attachments).where(and(oneOf(attachments.key, keys), sql`NOT ${oneOf(attachments.messageId, ids)}`))).map((a) => a.key))
  await deleteFiles([...keys.filter((key) => !shared.has(key)), ...gone.flatMap((x) => x.bodyKey ?? [])])

  // Messages by id, not by conversation: a mail that came in just now makes this fail as a whole, rather than leave its files behind.
  await db.batch([
    db.delete(attachments).where(oneOf(attachments.messageId, ids)),
    db.delete(ruleRuns).where(oneOf(ruleRuns.messageId, ids)),
    db.delete(messages).where(oneOf(messages.id, ids)),
    db.update(messages).set({ cc: without(messages.cc, email), bcc: without(messages.bcc, email) }).where(or(listed(messages.cc, email), listed(messages.bcc, email))),
    db.delete(ruleRuns).where(oneOf(ruleRuns.conversationId, own)),
    db.delete(notifications).where(oneOf(notifications.conversationId, own)),
    db.delete(conversationTags).where(oneOf(conversationTags.conversationId, own)),
    db.delete(writers).where(oneOf(writers.conversationId, own)),
    db.delete(merges).where(oneOf(merges.conversationId, own)),
    db.delete(conversations).where(oneOf(conversations.id, own)),
    db.delete(contacts).where(eq(contacts.email, email)),
    ...(company ? [db.delete(companyDomains).where(eq(companyDomains.companyId, company.id)), db.delete(companies).where(eq(companies.id, company.id))] : []),
    db.insert(erasures).values({ emailHash: await hashOf(email), userId: m.userId, conversations: own.length, messages: ids.length }),
  ])

  // The list shows a conversation's last message.
  for (const id of others) {
    const [last] = await db.select({ text: messages.text, at: messages.createdAt }).from(messages).where(eq(messages.conversationId, id)).orderBy(desc(messages.createdAt), desc(messages.id)).limit(1)
    await db.update(conversations).set(last ? { preview: previewOf(last.text), lastMessageAt: last.at } : { preview: "" }).where(eq(conversations.id, id))
  }
}

/** The last ones, for who has to show that it was done. */
export const listErasures = async (_m: Caller) => {
  const rows = await db.select().from(erasures).orderBy(desc(erasures.at)).limit(10)
  const users = rows.length ? await db.all<{ id: string; name: string }>(sql`SELECT id, name FROM user`) : []
  return rows.map((r) => ({ at: r.at.getTime(), by: users.find((u) => u.id === r.userId)?.name ?? null, conversations: r.conversations, messages: r.messages }))
}

/** When each of these addresses was erased here, for those that were. */
export const erasedAt = async (emails: string[]) => {
  const hashes = new Map(await Promise.all(unique(emails).map(async (email) => [await hashOf(email), email] as const)))
  const rows = await db.select({ hash: erasures.emailHash, at: erasures.at }).from(erasures).where(oneOf(erasures.emailHash, [...hashes.keys()])).orderBy(erasures.at)
  return new Map(rows.map((r) => [hashes.get(r.hash)!, r.at]))
}
