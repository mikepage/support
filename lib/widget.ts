// The chat widget (public/widget.js), for visitors of a website. There is no
// signed-in user here, so nothing in this file takes a Caller. What a visitor
// may do is decided by two things: the mailbox their website may use
// (routes/api/widget/_middleware.ts), and the token of the one conversation
// they started.
//
// The email address is what a visitor typed, and may be someone else's. So a
// chat always starts a new conversation, never joins or shows an older one of
// that address, and shows nothing that came or went after its first mail: the
// mail's writer is the address's real owner, who may not be the visitor.
import { and, asc, db, eq, sql } from "void/db"
import type * as z from "zod"
import { attachments, conversations, mailboxes, messages } from "../db/schema.ts"
import { accessError, notFound } from "./errors.ts"
import { previewOf, withoutSignature } from "./mail/format.ts"
import { openAgain, upsertContact } from "./mail/inbound.ts"
import { notifyAnswer } from "./notifications.ts"
import { runRules } from "./rules.ts"
import type { ChatMessage, ChatStart } from "./schemas.ts"

type Mailbox = typeof mailboxes.$inferSelect

/** How long a token works after the conversation's last message. */
const tokenLife = 30 * 24 * 60 * 60 * 1000

const hex = (bytes: Uint8Array) => [...bytes].map((b) => b.toString(16).padStart(2, "0")).join("")
const hashOf = async (token: string) => hex(new Uint8Array(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(token))))

/** The visitor's token from the Authorization header; null when it isn't one. */
export const tokenOf = (c: { req: { header(name: string): string | undefined } }) => /^Bearer ([0-9a-f]{64})$/.exec(c.req.header("authorization") ?? "")?.[1] ?? null

/** The mailbox, when this website may use it. Null says no more than that: not whether the mailbox exists. */
export const mailboxFor = async (address: string, website: string): Promise<Mailbox | null> => {
  const [mailbox] = await db.select().from(mailboxes).where(eq(mailboxes.address, address.trim().toLowerCase())).limit(1)
  return mailbox?.websites.includes(website) ? mailbox : null
}

/** The conversation a token opens, in this mailbox only. */
const conversationOf = async (mailbox: Mailbox, token: string | null) => {
  const [row] = token ? await db.select().from(conversations).where(and(eq(conversations.visitorHash, await hashOf(token)), eq(conversations.mailboxId, mailbox.id))).limit(1) : []
  if (!row || row.lastMessageAt.getTime() < Date.now() - tokenLife) throw notFound("No such conversation")
  return row
}

/** Its messages up to the first mail, and whether there was one. Every received mail has a Message-ID; what a visitor typed has none. */
const chatOf = async (conversationId: string) => {
  const thread = await db.select().from(messages).where(eq(messages.conversationId, conversationId)).orderBy(asc(messages.createdAt), asc(sql`${messages}.rowid`))
  const mail = thread.findIndex((m) => m.direction === "in" && m.messageId !== null)
  return { chat: mail === -1 ? thread : thread.slice(0, mail), byMail: mail !== -1 }
}

/** What the visitor sees: what they typed and what the team answered. No notes, no names of colleagues, no ids. */
export const readChat = async (mailbox: Mailbox, token: string | null) => {
  const conversation = await conversationOf(mailbox, token)
  const { chat, byMail } = await chatOf(conversation.id)
  // Nor what the team sent on to someone else.
  // An answer that wasn't sent reads "Not sent" in the inbox, so it isn't here either.
  const shown = chat.filter((m) => m.direction === "in" || (m.direction === "out" && !m.forwardOf && !["queued", "sending", "failed"].includes(m.status ?? "")))
  const answers = shown.filter((m) => m.direction === "out").map((m) => m.id)
  const files = answers.length ? await db.select({ messageId: attachments.messageId }).from(attachments).innerJoin(messages, eq(messages.id, attachments.messageId)).where(and(eq(messages.conversationId, conversation.id), eq(messages.direction, "out"))) : []
  return {
    byMail,
    messages: shown.map((m) => ({
      from: m.direction === "in" ? ("visitor" as const) : ("team" as const),
      text: m.direction === "in" ? m.text : withoutSignature(m.text, mailbox.signature),
      files: files.filter((f) => f.messageId === m.id).length,
      at: m.createdAt.getTime(),
    })),
  }
}

/** `authentic: false`: the inbox warns that nobody checked the address. */
const typed = (q: { id: string; conversationId: string; mailbox: Mailbox; email: string; text: string; now: Date }) =>
  db.insert(messages).values({ id: q.id, conversationId: q.conversationId, mailboxId: q.mailbox.id, direction: "in", fromEmail: q.email, toEmail: q.mailbox.address, text: q.text, authentic: false, createdAt: q.now })

/** A new conversation, whoever the address belongs to. The token is only ever in this answer: the database has its hash. */
export const startChat = async (mailbox: Mailbox, website: string, input: z.output<typeof ChatStart>) => {
  const now = new Date()
  const contact = await upsertContact(input.email)
  const id = crypto.randomUUID()
  const messageId = crypto.randomUUID()
  const token = hex(crypto.getRandomValues(new Uint8Array(32)))
  await db.batch([
    db.insert(conversations).values({ id, mailboxId: mailbox.id, contactId: contact.id, subject: previewOf(input.text, 80), preview: previewOf(input.text), unread: true, lastMessageAt: now, status: contact.spam ? "spam" : "open", website, visitorHash: await hashOf(token) }),
    typed({ id: messageId, conversationId: id, mailbox, email: contact.email, text: input.text, now }),
  ])
  await runRules(messageId, "new")
  return { token, ...(await readChat(mailbox, token)) }
}

/** Another message in the visitor's conversation, which opens it again. */
export const writeChat = async (mailbox: Mailbox, token: string | null, input: z.output<typeof ChatMessage>) => {
  const { id } = await conversationOf(mailbox, token)
  const { chat, byMail } = await chatOf(id)
  if (byMail) throw accessError(409, "This conversation continues by mail.", "CONTINUES_BY_MAIL")
  const now = new Date()
  const messageId = crypto.randomUUID()
  await db.batch([
    db.update(conversations).set({ preview: previewOf(input.text), unread: true, lastMessageAt: now, status: openAgain, snoozedUntil: null }).where(eq(conversations.id, id)),
    typed({ id: messageId, conversationId: id, mailbox, email: chat.find((m) => m.direction === "in")!.fromEmail!, text: input.text, now }),
  ])
  await notifyAnswer(id, messageId)
  await runRules(messageId, "reply")
  return readChat(mailbox, token)
}
