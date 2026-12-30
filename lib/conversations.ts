// Conversations, for the inbox pages. Every function takes the checked caller
// (access.requireRole). Everyone with a role sees every mailbox.
import { and, asc, db, desc, eq, gt, inArray, isNull, lt, ne, or, sql, type SQL } from "void/db"
import { storage } from "void/storage"
import type * as z from "zod"
import { attachments, contacts, conversations, conversationTags, mailboxes, messages, writers } from "../db/schema.ts"
import { companyOf } from "./companies.ts"
import { accessError, notFound } from "./errors.ts"
import { previewOf } from "./mail/format.ts"
import type { StoredBody } from "./mail/inbound.ts"
import { everyoneIn } from "./mail/recipients.ts"
import { recipientsOf, usualCopies } from "./mail/outbound.ts"
import { plainAddress } from "./mail/threading.ts"
import { notifyAssigned, notifyMentions } from "./notifications.ts"
import type { Caller } from "./roles.ts"
import type { ConversationList, ConversationStatus } from "./schemas.ts"
import type { SavedView } from "./views.ts"

// A snoozed conversation is open again once its time has passed: decided when
// it is read, so nothing has to run at that moment.
const isOpen = (now: Date) => sql`(${conversations.status} = 'open' OR (${conversations.status} = 'snoozed' AND ${conversations.snoozedUntil} <= ${now.getTime()}))`
const isSnoozed = (now: Date) => sql`(${conversations.status} = 'snoozed' AND ${conversations.snoozedUntil} > ${now.getTime()})`

const statusOf = (row: { status: (typeof conversations.$inferSelect)["status"]; snoozedUntil: Date | null }, now: Date) => (row.status === "snoozed" && row.snoozedUntil && row.snoozedUntil <= now ? "open" : row.status)

const inView = (m: Caller, view: z.output<typeof ConversationList>["view"], now: Date): SQL | undefined =>
  ({
    open: isOpen(now),
    mine: and(isOpen(now), eq(conversations.assigneeId, m.userId)),
    unassigned: and(isOpen(now), sql`${conversations.assigneeId} IS NULL`),
    snoozed: isSnoozed(now),
    closed: eq(conversations.status, "closed"),
    all: ne(conversations.status, "spam"),
    spam: eq(conversations.status, "spam"),
  })[view]

/** When someone of us last answered the customer, 0 for never. A note, a forwarded mail or an automatic answer is no answer. */
export const answeredAt = sql`coalesce((SELECT max(a.created_at) FROM messages a WHERE a.conversation_id = ${conversations.id} AND a.direction = 'out' AND a.forward_of IS NULL AND a.automatic = 0 AND a.status NOT IN ('failed', 'bounced')), 0)`

const oneOf = (values: string[]) => sql.join(values.map((v) => sql`${v}`), sql`, `)
/** What a shared view lets through (lib/views.ts). */
const inSaved = (v: SavedView | undefined, now: Date): SQL | undefined => {
  if (!v) return undefined
  const tagged = (tags: string[]) => sql`EXISTS (SELECT 1 FROM conversation_tags t WHERE t.conversation_id = ${conversations.id} AND t.tag COLLATE NOCASE IN (${oneOf(tags)}))`
  const people = v.assignees.filter((x) => x !== "nobody")
  return and(
    v.mailboxes.length ? inArray(conversations.mailboxId, v.mailboxes) : undefined,
    v.tags.length ? tagged(v.tags) : undefined,
    v.withoutTags.length ? sql`NOT ${tagged(v.withoutTags)}` : undefined,
    v.assignees.length ? or(people.length ? inArray(conversations.assigneeId, people) : undefined, people.length < v.assignees.length ? isNull(conversations.assigneeId) : undefined) : undefined,
    v.hours ? sql`EXISTS (SELECT 1 FROM messages w WHERE w.conversation_id = ${conversations.id} AND w.direction = 'in' AND w.automatic = 0 AND w.created_at <= ${now.getTime() - v.hours * 3_600_000} AND w.created_at > ${answeredAt})` : undefined,
  )
}

/** People who can be given a conversation: everyone but viewers. Better Auth's table isn't in db/schema.ts. */
export const teammates = async () => db.all<{ id: string; name: string }>(sql`SELECT id, name FROM user WHERE role IS NOT NULL AND role <> 'viewer' ORDER BY name`)

const names = async () => new Map((await db.all<{ id: string; name: string }>(sql`SELECT id, name FROM user`)).map((u) => [u.id, u.name]))

/** Latest activity first, keyset paginated on (lastMessageAt, id). */
export const listConversations = async (m: Caller, query: z.output<typeof ConversationList>, saved?: SavedView) => {
  const now = new Date()
  const pattern = query.q ? `%${query.q.replace(/[\\%_]/g, "\\$&")}%` : undefined
  const like = (column: unknown) => sql`${column} LIKE ${pattern} ESCAPE '\\'`
  const [at, id] = query.cursor?.split("_") ?? []
  const after = at && id && Number.isFinite(Number(at)) ? new Date(Number(at)) : undefined
  const rows = await db
    .select({ conversation: conversations, contact: { name: contacts.name, email: contacts.email }, mailbox: mailboxes.name, last: sql<"in" | "out" | "note" | null>`(SELECT ${messages.direction} FROM ${messages} WHERE ${messages.conversationId} = ${conversations.id} ORDER BY ${messages.createdAt} DESC, ${messages.id} DESC LIMIT 1)` })
    .from(conversations)
    .innerJoin(contacts, eq(contacts.id, conversations.contactId))
    .innerJoin(mailboxes, eq(mailboxes.id, conversations.mailboxId))
    .where(
      and(
        inView(m, query.view, now),
        inSaved(saved, now),
        query.mailbox ? eq(conversations.mailboxId, query.mailbox) : undefined,
        query.tag ? sql`EXISTS (SELECT 1 FROM ${conversationTags} WHERE ${conversationTags.conversationId} = ${conversations.id} AND ${conversationTags.tag} = ${query.tag})` : undefined,
        query.company ? eq(contacts.companyId, query.company) : undefined,
        pattern
          ? or(
              like(conversations.subject),
              like(contacts.email),
              like(contacts.name),
              sql`EXISTS (SELECT 1 FROM companies k WHERE k.id = ${contacts.companyId} AND ${like(sql`k.name`)})`,
              sql`EXISTS (SELECT 1 FROM ${messages} WHERE ${messages.conversationId} = ${conversations.id} AND ${like(messages.text)})`,
            )
          : undefined,
        after && id ? or(lt(conversations.lastMessageAt, after), and(eq(conversations.lastMessageAt, after), lt(conversations.id, id))) : undefined,
      ),
    )
    .orderBy(desc(conversations.lastMessageAt), desc(conversations.id))
    .limit(query.limit + 1)
  const page = rows.slice(0, query.limit)
  const people = page.some((r) => r.conversation.assigneeId) ? await names() : new Map<string, string>()
  const last = page.at(-1)?.conversation
  const tags = page.length ? await db.select().from(conversationTags).where(inArray(conversationTags.conversationId, page.map((r) => r.conversation.id))).orderBy(conversationTags.tag) : []
  return {
    items: page.map(({ conversation: c, contact, mailbox, last: latest }) => ({
      id: c.id,
      subject: c.subject,
      preview: c.preview,
      /** What the preview is of: their mail, ours or a note. */
      last: latest,
      who: contact.name ?? plainAddress(contact.email),
      email: plainAddress(contact.email),
      mailbox,
      status: statusOf(c, now),
      assignee: c.assigneeId ? (people.get(c.assigneeId) ?? null) : null,
      unread: c.unread,
      tags: tags.filter((x) => x.conversationId === c.id).map((x) => x.tag),
      at: c.lastMessageAt.getTime(),
    })),
    nextCursor: rows.length > query.limit && last ? `${last.lastMessageAt.getTime()}_${last.id}` : null,
  }
}

/** How many open conversations each view holds, for the tabs. */
export const countConversations = async (m: Caller, { mailbox, company }: { mailbox?: string | undefined; company?: string | undefined } = {}, saved?: SavedView) => {
  const now = new Date()
  const [row] = await db
    .select({
      open: sql<number>`count(*)`,
      mine: sql<number>`coalesce(sum(${conversations.assigneeId} = ${m.userId}), 0)`,
      unassigned: sql<number>`coalesce(sum(${conversations.assigneeId} IS NULL), 0)`,
    })
    .from(conversations)
    .where(and(isOpen(now), mailbox ? eq(conversations.mailboxId, mailbox) : undefined, company ? sql`${conversations.contactId} IN (SELECT id FROM contacts WHERE company_id = ${company})` : undefined, inSaved(saved, now)))
  return row!
}

/** How many open conversations each shared view holds, and the whole inbox. */
export const countSaved = async (_m: Caller, views: SavedView[]) => {
  const now = new Date()
  const count = (v?: SavedView) => db.select({ open: sql<number>`count(*)` }).from(conversations).where(and(isOpen(now), inSaved(v, now)))
  const [all, ...each] = await db.batch([count(), ...views.map(count)])
  return { all: all[0]!.open, each: each.map((rows) => rows[0]!.open) }
}

/** A conversation with its messages, oldest first. */
export const getConversation = async (m: Caller, id: string) => {
  const now = new Date()
  const [row] = await db
    .select({ conversation: conversations, contact: contacts, mailbox: mailboxes })
    .from(conversations)
    .innerJoin(contacts, eq(contacts.id, conversations.contactId))
    .innerJoin(mailboxes, eq(mailboxes.id, conversations.mailboxId))
    .where(eq(conversations.id, id))
    .limit(1)
  if (!row) throw notFound("No such conversation")
  const { conversation: c, contact, mailbox } = row

  const thread = await db.select().from(messages).where(eq(messages.conversationId, id)).orderBy(asc(messages.createdAt), asc(messages.id))
  const files = await db
    .select({ id: attachments.id, messageId: attachments.messageId, filename: attachments.filename, size: attachments.size, contentId: attachments.contentId })
    .from(attachments)
    .innerJoin(messages, eq(messages.id, attachments.messageId))
    .where(eq(messages.conversationId, id))
  const people = await names()
  const tags = await db.select({ tag: conversationTags.tag }).from(conversationTags).where(eq(conversationTags.conversationId, id)).orderBy(conversationTags.tag)
  const recipients = await recipientsOf(id)
  const blocked = await db.select({ email: contacts.email, reason: contacts.blocked }).from(contacts).where(and(inArray(contacts.email, everyoneIn(recipients, thread).slice(0, 80)), sql`${contacts.blocked} IS NOT NULL`))
  const earlier = await db
    .select({ id: conversations.id, subject: conversations.subject, lastMessageAt: conversations.lastMessageAt })
    .from(conversations)
    .where(and(eq(conversations.contactId, c.contactId), sql`${conversations.id} <> ${id}`))
    .orderBy(desc(conversations.lastMessageAt))
    .limit(5)
  const mergeable = canMerge(c)
    ? await db
        .select({ id: conversations.id, subject: conversations.subject, lastMessageAt: conversations.lastMessageAt })
        .from(conversations)
        .where(and(eq(conversations.contactId, c.contactId), eq(conversations.mailboxId, c.mailboxId), ne(conversations.id, id), ne(conversations.status, "spam"), isNull(conversations.website)))
        .orderBy(desc(conversations.lastMessageAt))
        .limit(50)
    : []

  return {
    id,
    subject: c.subject,
    status: statusOf(c, now),
    snoozedUntil: c.snoozedUntil?.getTime() ?? null,
    assigneeId: c.assigneeId,
    unread: c.unread,
    tags: tags.map((x) => x.tag),
    writing: await writingNow(m, id),
    /** Where a visitor started it in the chat widget; null for mail. */
    website: c.website ? new URL(c.website).host : null,
    mailbox: { name: mailbox.name, address: mailbox.address, signature: mailbox.signature, signatureHtml: mailbox.signatureHtml },
    contact: { name: contact.name, email: contact.email, spam: contact.spam, since: contact.createdAt.getTime() },
    company: await companyOf(c.contactId),
    recipients,
    /** Who gets a copy of an answer to the contact, unless the writer changes it. */
    cc: await usualCopies(contact.email, thread),
    blocked: blocked.map((b) => ({ email: b.email, reason: b.reason! })),
    earlier: earlier.map((e) => ({ id: e.id, subject: e.subject, at: e.lastMessageAt.getTime() })),
    /** Those that can be put into this one (lib/triage.ts). */
    mergeable: mergeable.map((e) => ({ id: e.id, subject: e.subject, at: e.lastMessageAt.getTime() })),
    messages: await Promise.all(
      thread.map(async (x) => {
        const body = x.bodyKey ? await storage.get(x.bodyKey).then((o) => o?.json<StoredBody>()) : null
        return {
          id: x.id,
          direction: x.direction,
          /** Written by the caller. */
          mine: x.authorId === m.userId,
          author: x.authorId ? (people.get(x.authorId) ?? null) : (x.authorName ?? x.fromName ?? (x.fromEmail && plainAddress(x.fromEmail))),
          email: x.direction === "in" ? x.fromEmail : x.toEmail,
          replyTo: x.replyTo,
          cc: x.cc,
          bcc: x.bcc,
          /** The message we sent on to someone. */
          forwardOf: x.forwardOf,
          text: body?.text ?? x.text,
          html: body?.html ?? x.html,
          // The Worker stopped halfway: nobody will come back to finish it.
          status: x.status === "sending" && now.getTime() - x.createdAt.getTime() > 2 * 60_000 ? ("unknown" as const) : x.status,
          error: x.error,
          /** Milliseconds until it goes out, while it waits. */
          sendsIn: x.status === "queued" && x.sendAt ? x.sendAt.getTime() - now.getTime() : null,
          /** The caller can still take it back. */
          canUndo: x.status === "queued" && x.authorId === m.userId,
          /** Typed in the chat widget, by someone who only says the address is theirs. */
          chat: c.website !== null && x.direction === "in" && x.messageId === null,
          /** A rule wrote it; `author` is its name. */
          byRule: x.automatic && x.direction !== "in",
          /** The sender's address may be forged. */
          suspicious: x.authentic === false,
          at: x.createdAt.getTime(),
          files: files.filter((f) => f.messageId === x.id).map(({ messageId: _, ...f }) => f),
        }
      }),
    ),
  }
}

/**
 * Mail only: in a chat from the website the visitor reads all of our answers,
 * and they only said that the address is theirs.
 */
export const canMerge = (c: Pick<typeof conversations.$inferSelect, "status" | "website">) => c.website === null && c.status !== "spam"

const change = async (id: string, set: Partial<typeof conversations.$inferInsert>) => {
  const changed = await db.update(conversations).set(set).where(eq(conversations.id, id)).returning({ id: conversations.id })
  if (!changed.length) throw notFound("No such conversation")
}

/** How many there were. What comes out of Spam is no spam, so its sender isn't blocked any longer either. */
export const setStatuses = async (ids: string[], input: z.output<typeof ConversationStatus>) => {
  const found = await db.select({ status: conversations.status, contactId: conversations.contactId }).from(conversations).where(inArray(conversations.id, ids))
  await db
    .update(conversations)
    .set({ status: input.status, snoozedUntil: input.status === "snoozed" ? new Date(input.until!) : null, ...(input.status === "spam" ? { unread: false } : {}) })
    .where(inArray(conversations.id, ids))
  const cleared = input.status === "spam" ? [] : found.filter((c) => c.status === "spam").map((c) => c.contactId)
  if (cleared.length) await db.update(contacts).set({ spam: false }).where(inArray(contacts.id, cleared))
  return found.length
}

export const setStatus = async (_m: Caller, id: string, input: z.output<typeof ConversationStatus>) => {
  if (!(await setStatuses([id], input))) throw notFound("No such conversation")
}

export const setUnread = (_m: Caller, id: string, unread: boolean) => change(id, { unread })

export const assign = async (m: Caller, id: string, assigneeId: string | null) => {
  if (assigneeId && !(await teammates()).some((u) => u.id === assigneeId)) throw accessError(400, "That person can't be given a conversation.", "NOT_A_TEAMMATE")
  const [before] = await db.select({ assigneeId: conversations.assigneeId }).from(conversations).where(eq(conversations.id, id))
  await change(id, { assigneeId })
  if (assigneeId && assigneeId !== before?.assigneeId) await notifyAssigned(id, assigneeId, m.userId)
}

/** Every tag in use. */
export const listTags = async () => (await db.selectDistinct({ tag: conversationTags.tag }).from(conversationTags).orderBy(conversationTags.tag)).map((r) => r.tag)

export const addTag = async (_m: Caller, id: string, tag: string) => {
  if (!(await db.$count(conversations, eq(conversations.id, id)))) throw notFound("No such conversation")
  // "bug" joins "Bug" rather than becoming a second tag.
  const known = (await listTags()).find((other) => other.toLowerCase() === tag.toLowerCase())
  await db.insert(conversationTags).values({ conversationId: id, tag: known ?? tag }).onConflictDoNothing()
}

export const removeTag = async (_m: Caller, id: string, tag: string) => {
  await db.delete(conversationTags).where(and(eq(conversationTags.conversationId, id), eq(conversationTags.tag, tag)))
}

// The page says so every 8 seconds while there is text in the box.
const stillWriting = 25_000

/** The names of colleagues who are writing an answer right now. */
export const writingNow = async (m: Caller, id: string) => {
  const rows = await db.select({ userId: writers.userId }).from(writers).where(and(eq(writers.conversationId, id), ne(writers.userId, m.userId), gt(writers.at, new Date(Date.now() - stillWriting))))
  if (!rows.length) return []
  const people = await names()
  return rows.map((r) => people.get(r.userId)).filter((name): name is string => Boolean(name))
}

/** The caller is writing an answer, or stopped. Answers who else is. */
export const setWriting = async (m: Caller, id: string, writing: boolean) => {
  if (!(await db.$count(conversations, eq(conversations.id, id)))) throw notFound("No such conversation")
  const at = new Date()
  if (writing) await db.insert(writers).values({ conversationId: id, userId: m.userId, at }).onConflictDoUpdate({ target: [writers.conversationId, writers.userId], set: { at } })
  else await db.delete(writers).where(and(eq(writers.conversationId, id), eq(writers.userId, m.userId)))
  return writingNow(m, id)
}

/** A note only the team sees. A colleague it names with an "@" hears of it. */
export const addNote = async (m: Caller, id: string, text: string) => {
  const [c] = await db.select({ mailboxId: conversations.mailboxId }).from(conversations).where(eq(conversations.id, id))
  if (!c) throw notFound("No such conversation")
  const now = new Date()
  await db.batch([
    db.insert(messages).values({ conversationId: id, mailboxId: c.mailboxId, direction: "note", authorId: m.userId, text, createdAt: now }),
    db.update(conversations).set({ preview: previewOf(text), lastMessageAt: now }).where(eq(conversations.id, id)),
  ])
  await notifyMentions(id, text, m.userId)
}

/** Mail to an address goes out again after a bounce or complaint. */
export const unblock = async (_m: Caller, id: string, email: string) => {
  const sent = await db.select({ direction: messages.direction, toEmail: messages.toEmail, cc: messages.cc, bcc: messages.bcc }).from(messages).where(eq(messages.conversationId, id))
  if (!everyoneIn(await recipientsOf(id), sent).includes(email)) throw notFound("No such address in this conversation")
  // Cloudflare may still hold it back on a list of its own; the send then says so (lib/mail/cloudflare.ts).
  await db.update(contacts).set({ blocked: null }).where(eq(contacts.email, email))
}

export const getAttachment = async (_m: Caller, id: string) => {
  const [file] = await db.select().from(attachments).where(eq(attachments.id, id)).limit(1)
  const object = file && (await storage.get(file.key))
  if (!object) throw notFound("No such attachment")
  return { file, object }
}
