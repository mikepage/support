// Mail from a mailbox: an answer in a conversation, or the first mail of one.
//
// After EmailFlare's compose route (https://github.com/0xdps/emailflare),
// Elastic License 2.0: lib/mail/LICENSE.emailflare. Changed: the message is stored before it is sent, so a failed one can
// be retried.
import { and, db, desc, eq, gt, inArray, isNotNull, lte, sql } from "void/db"
import { queues } from "void/queues"
import { storage } from "void/storage"
import { attachments, contacts, conversations, mailboxes, messages, writers } from "../../db/schema.ts"
import { accessError } from "../errors.ts"
import type { Caller } from "../roles.ts"
import { claimUploads, dropUploads, largestUpload } from "../uploads.ts"
import { previewOf, textToHtml, withoutSignature } from "./format.ts"
import { sendMail } from "./cloudflare.ts"
import { openAgain, upsertContact, type StoredBody } from "./inbound.ts"
import { copiesFor } from "./recipients.ts"
import { forwardSubject, newToken, replySubject, replyToAddress } from "./threading.ts"

const refuse = (code: string, error: string) => accessError(409, error, code)

const refuseBlocked = async (...emails: string[]) => {
  if (await db.$count(contacts, and(inArray(contacts.email, emails), isNotNull(contacts.blocked)))) throw refuse("CONTACT_BLOCKED", "Mail to this address bounced or was reported as spam. Allow mail to it first.")
}

/** Whoever we write to is no spammer: otherwise their answer would go to Spam. */
const allowSender = (email: string) => db.update(contacts).set({ spam: false }).where(and(eq(contacts.email, email), eq(contacts.spam, true)))

/** Everyone an answer in this conversation can go to: the contact first, then whoever else wrote. */
export const recipientsOf = async (conversationId: string): Promise<string[]> => {
  const received = await db
    .select({ from: messages.fromEmail, replyTo: messages.replyTo })
    .from(messages)
    .where(and(eq(messages.conversationId, conversationId), eq(messages.direction, "in")))
    .orderBy(desc(messages.createdAt))
  const [contact] = await db
    .select({ email: contacts.email })
    .from(conversations)
    .innerJoin(contacts, eq(contacts.id, conversations.contactId))
    .where(eq(conversations.id, conversationId))
  // The contact first: who else gets to answer is a choice, not a default,
  // since anyone with the mail's address can write into the conversation.
  return [...new Set([contact?.email, ...received.map((m) => m.replyTo ?? m.from)].filter((e): e is string => Boolean(e)))]
}

type Copies = { cc?: string[] | undefined; bcc?: string[] | undefined }

/** Each address once: To, else Cc, else Bcc. Not the mailbox itself. */
const copies = (mailbox: { address: string; inboundAddress: string }, to: string, input: Copies) => {
  const taken = new Set([to, mailbox.address, mailbox.inboundAddress])
  const once = (list: string[] = []) => list.filter((address) => !taken.has(address) && taken.add(address))
  return { cc: once(input.cc), bcc: once(input.bcc) }
}

/** Everyone who gets a copy of an answer to the contact by default (lib/mail/recipients.ts), without those we may not mail. */
export const usualCopies = async (contact: string, thread: Parameters<typeof copiesFor>[1]) => {
  const cc = copiesFor(contact, thread)
  if (!cc.length) return []
  const blocked = new Set((await db.select({ email: contacts.email }).from(contacts).where(and(inArray(contacts.email, cc), isNotNull(contacts.blocked)))).map((c) => c.email))
  return cc.filter((address) => !blocked.has(address))
}

/** A forwarded message under what we wrote: its header lines, then the mail as it came. */
const quoted = async (id: string, subject: string) => {
  const [m] = await db.select().from(messages).where(eq(messages.id, id))
  if (!m) throw new Error("The forwarded message is gone")
  const [mailbox] = await db.select({ name: mailboxes.name, address: mailboxes.address }).from(mailboxes).where(eq(mailboxes.id, m.mailboxId))
  const body = m.bodyKey ? await storage.get(m.bodyKey).then((o) => o?.json<StoredBody>()) : { text: m.text, html: m.html }
  if (!body) throw new Error("The forwarded message is missing from storage")
  const from = m.direction === "in" ? { name: m.fromName, email: m.fromEmail } : { name: mailbox!.name, email: mailbox!.address }
  // Not who was in Bcc: nobody outside may know.
  const head = [
    "---------- Forwarded message ----------",
    `From: ${from.name && from.name !== from.email ? `${from.name} <${from.email ?? ""}>` : (from.email ?? "")}`,
    `Date: ${m.createdAt.toUTCString()}`,
    `Subject: ${subject}`,
    `To: ${m.toEmail ?? ""}`,
    ...(m.cc.length ? [`Cc: ${m.cc.join(", ")}`] : []),
  ].join("\n")
  // It goes into our own mail: its styles stay, the frame around them doesn't.
  const html = body.html?.replace(/<!doctype[^>]*>|<title\b[^]*?<\/title>|<meta\b[^>]*>|<\/?(html|head|body)\b[^>]*>/gi, "") ?? textToHtml(body.text)
  return { text: `${head}\n\n${body.text}`, html: `${textToHtml(head)}<br><br>\n${html}` }
}

/** Sends a stored message and records how it went. */
const deliver = async (id: string) => {
  const [row] = await db
    .select({ message: messages, subject: conversations.subject, mailbox: mailboxes })
    .from(messages)
    .innerJoin(conversations, eq(conversations.id, messages.conversationId))
    .innerJoin(mailboxes, eq(mailboxes.id, messages.mailboxId))
    .where(eq(messages.id, id))
  const { message, mailbox, subject } = row!
  const original = message.forwardOf ? await quoted(message.forwardOf, subject) : null
  // A forwarded mail starts on its own for whoever gets it.
  const [last] = await db
    .select({ messageId: messages.messageId, references: messages.references })
    .from(messages)
    .where(and(eq(messages.conversationId, message.conversationId), eq(messages.direction, "in")))
    .orderBy(desc(messages.createdAt))
    .limit(1)
  const answered = original ? undefined : last

  // Its text ends with the signature as text; the HTML gets the real one.
  const unsigned = withoutSignature(message.text, mailbox.signature)
  const signed = mailbox.signatureHtml !== "" && unsigned !== message.text
  const typed = signed ? unsigned : message.text

  const files = []
  for (const file of await db.select().from(attachments).where(eq(attachments.messageId, id))) {
    const object = await storage.get(file.key)
    if (!object) throw new Error("An attachment is missing from storage")
    files.push({ filename: file.filename, type: file.contentType, content: await object.arrayBuffer(), ...(file.contentId && original?.html.includes(`cid:${file.contentId}`) ? { contentId: file.contentId } : {}) })
  }

  const result = await sendMail({
    from: { email: mailbox.address, name: mailbox.name },
    to: message.toEmail!,
    cc: message.cc,
    bcc: message.bcc,
    replyTo: { email: replyToAddress(mailbox.inboundAddress, message.threadToken!), name: mailbox.name },
    subject: original ? forwardSubject(subject) : answered ? replySubject(subject) : subject,
    text: [message.text, original?.text].filter(Boolean).join("\n\n"),
    html: [typed && textToHtml(typed), signed && mailbox.signatureHtml, original?.html].filter(Boolean).join("<br><br>\n"),
    headers: {
      // Tells an out-of-office and other machines not to answer (RFC 3834).
      ...(message.automatic ? { "Auto-Submitted": "auto-replied", "X-Auto-Response-Suppress": "All" } : {}),
      ...(answered?.messageId ? { "In-Reply-To": answered.messageId, References: answered.references ?? answered.messageId } : {}),
    },
    files,
  })
  await db.update(messages).set(result).where(and(eq(messages.id, id), eq(messages.status, "sending")))
  return result.status
}

/** How long a writer can take a mail back. */
export const holdSeconds = 10

const starting = (hold: boolean | undefined, now: Date) => (hold ? { status: "queued" as const, sendAt: new Date(now.getTime() + holdSeconds * 1000) } : { status: "sending" as const })

/** Sends it now, or in a few seconds. */
const send = async (id: string, hold: boolean | undefined) => {
  if (!hold) return deliver(id)
  try {
    await queues.outgoing.send({ id }, { delaySeconds: holdSeconds })
    return "queued" as const
  } catch (error) {
    // Better no way back than a mail that stays here.
    console.error(JSON.stringify({ type: "queue-failed", error: (error as Error).message }))
    return sendQueued(id)
  }
}

/** Sends a mail that waited, unless it was taken back or is out already. Its writer has moved on: when it fails, the conversation is open and unread again. */
export const sendQueued = async (id: string) => {
  const [claimed] = await db.update(messages).set({ status: "sending", sendAt: null }).where(and(eq(messages.id, id), eq(messages.status, "queued"))).returning({ conversationId: messages.conversationId })
  if (!claimed) return null
  const status = await deliver(id).catch(async (error: Error) => {
    console.error(JSON.stringify({ type: "send-failed", error: error.message }))
    await db.update(messages).set({ status: "unknown", error: error.message.slice(0, 500) }).where(and(eq(messages.id, id), eq(messages.status, "sending")))
    return "unknown" as const
  })
  if (status !== "sent") await db.update(conversations).set({ status: openAgain, snoozedUntil: null, unread: true }).where(eq(conversations.id, claimed.conversationId))
  return status
}

/** What the queue lost. */
export const sendLeftOver = async (now: Date) => {
  const late = await db.select({ id: messages.id }).from(messages).where(lte(messages.sendAt, new Date(now.getTime() - 60_000))).limit(20)
  for (const { id } of late) await sendQueued(id)
}

const withSignature = (text: string, signature: string, signed = true) => (signed && signature.trim() ? `${text.trim()}\n\n${signature.trim()}` : text.trim())

/** An answer. The conversation becomes the sender's when it was nobody's. */
export const reply = async (caller: Caller, conversationId: string, input: Copies & { text: string; to?: string | undefined; close?: boolean | undefined; files?: string[] | undefined; seen?: string | undefined; hold?: boolean | undefined; signed?: boolean | undefined }) => {
  const [conversation] = await db
    .select({ assigneeId: conversations.assigneeId, mailbox: mailboxes })
    .from(conversations)
    .innerJoin(mailboxes, eq(mailboxes.id, conversations.mailboxId))
    .where(eq(conversations.id, conversationId))
  if (!conversation) throw accessError(404, "No such conversation", "NOT_FOUND")
  const allowed = await recipientsOf(conversationId)
  const to = input.to?.toLowerCase() || allowed[0]!
  if (!allowed.includes(to)) throw refuse("NOT_IN_CONVERSATION", "That address isn't in this conversation.")
  const others = copies(conversation.mailbox, to, input)
  await refuseBlocked(to, ...others.cc, ...others.bcc)

  // A colleague answered, or the customer wrote again, while this was typed.
  if (input.seen) {
    const [newest] = await db
      .select({ id: messages.id })
      .from(messages)
      .where(and(eq(messages.conversationId, conversationId), inArray(messages.direction, ["in", "out"])))
      .orderBy(desc(messages.createdAt), desc(messages.id))
      .limit(1)
    if (newest && newest.id !== input.seen) throw refuse("NEWER_MESSAGE", "There is a newer mail in this conversation. Read it, then send yours again.")
  }

  const now = new Date()
  const id = crypto.randomUUID()
  const text = withSignature(input.text, conversation.mailbox.signature, input.signed)
  const files = await claimUploads(caller, id, input.files ?? [])
  await db.batch([
    db.insert(messages).values({ id, conversationId, mailboxId: conversation.mailbox.id, direction: "out", authorId: caller.userId, toEmail: to, ...others, text, threadToken: newToken(), ...starting(input.hold, now), createdAt: now }),
    db
      .update(conversations)
      .set({ preview: previewOf(text), lastMessageAt: now, unread: false, assigneeId: conversation.assigneeId ?? caller.userId, status: sql`CASE WHEN ${conversations.status} = 'spam' THEN 'open' ELSE ${conversations.status} END`, ...(input.hold && input.close ? { status: "closed" as const, snoozedUntil: null } : {}) })
      .where(eq(conversations.id, conversationId)),
    allowSender(to),
    db.delete(writers).where(and(eq(writers.conversationId, conversationId), eq(writers.userId, caller.userId))),
    ...files.map((file) => db.insert(attachments).values(file)),
  ])
  await dropUploads(caller, input.files ?? [])
  const status = await send(id, input.hold)
  // Only once it is out (one that waits: sendQueued() opens it again): a failed answer keeps the conversation where someone sees it.
  if (input.close && status === "sent") await db.update(conversations).set({ status: "closed", snoozedUntil: null }).where(eq(conversations.id, conversationId))
  return status
}

/**
 * An answer from a rule (lib/rules.ts). The conversation stays unread and
 * unassigned: nobody has looked at it yet. Null when it isn't sent on purpose:
 * the address is blocked, or got an automatic answer in the last 24 hours, so
 * two machines can't keep each other busy.
 */
export const sendAutomatic = async (input: { conversationId: string; to: string; text: string; authorName: string }) => {
  const now = new Date()
  const [contact] = await db.select({ blocked: contacts.blocked }).from(contacts).where(eq(contacts.email, input.to)).limit(1)
  if (contact?.blocked) return null
  if (await db.$count(messages, and(eq(messages.toEmail, input.to), eq(messages.automatic, true), eq(messages.direction, "out"), gt(messages.createdAt, new Date(now.getTime() - 24 * 60 * 60 * 1000))))) return null
  const [mailbox] = await db.select({ id: mailboxes.id, signature: mailboxes.signature }).from(conversations).innerJoin(mailboxes, eq(mailboxes.id, conversations.mailboxId)).where(eq(conversations.id, input.conversationId))
  const id = crypto.randomUUID()
  await db.insert(messages).values({ id, conversationId: input.conversationId, mailboxId: mailbox!.id, direction: "out", authorName: input.authorName, automatic: true, toEmail: input.to, text: withSignature(input.text, mailbox!.signature), threadToken: newToken(), status: "sending", createdAt: now })
  return deliver(id)
}

/**
 * Sends a message of the conversation on to someone, who may be anyone. Their
 * answer comes back into this conversation; the customer sees neither.
 */
export const forward = async (caller: Caller, conversationId: string, input: Copies & { id: string; to: string; text: string; files: boolean; hold?: boolean | undefined; signed?: boolean | undefined }) => {
  const [found] = await db
    .select({ message: messages, assigneeId: conversations.assigneeId, preview: conversations.preview, mailbox: mailboxes })
    .from(messages)
    .innerJoin(conversations, eq(conversations.id, messages.conversationId))
    .innerJoin(mailboxes, eq(mailboxes.id, conversations.mailboxId))
    .where(and(eq(messages.id, input.id), eq(messages.conversationId, conversationId)))
  // A note is for the team only.
  if (!found || found.message.direction === "note" || found.message.forwardOf) throw accessError(404, "No such message", "NOT_FOUND")
  const { mailbox } = found
  if ([mailbox.address, mailbox.inboundAddress].includes(input.to)) throw refuse("OWN_MAILBOX", "That is this mailbox's own address.")
  const others = copies(mailbox, input.to, input)
  await refuseBlocked(input.to, ...others.cc, ...others.bcc)

  const now = new Date()
  const id = crypto.randomUUID()
  const originals = await db.select().from(attachments).where(eq(attachments.messageId, input.id))
  // Pictures in the mail itself belong to it, also without its files.
  const files = originals.filter((f) => input.files || f.contentId)
  if (files.reduce((sum, f) => sum + f.size, 0) > largestUpload) throw accessError(413, "Files can be 15 MB together.", "FILES_TOO_LARGE")
  const text = withSignature(input.text, mailbox.signature, input.signed)
  await db.batch([
    db.insert(messages).values({ id, conversationId, mailboxId: mailbox.id, direction: "out", authorId: caller.userId, toEmail: input.to, ...others, text, forwardOf: input.id, threadToken: newToken(), ...starting(input.hold, now), createdAt: now }),
    db
      .update(conversations)
      .set({ preview: input.text ? previewOf(input.text) : found.preview, lastMessageAt: now, unread: false, assigneeId: found.assigneeId ?? caller.userId })
      .where(eq(conversations.id, conversationId)),
    // The same object in R2: a message never changes.
    ...files.map((f) => db.insert(attachments).values({ ...f, id: crypto.randomUUID(), messageId: id })),
  ])
  return send(id, input.hold)
}

/** A new conversation, started by us. */
export const compose = async (caller: Caller, input: Copies & { mailboxId: string; to: string; subject: string; text: string; hold?: boolean | undefined; signed?: boolean | undefined }) => {
  const [mailbox] = await db.select().from(mailboxes).where(eq(mailboxes.id, input.mailboxId)).limit(1)
  if (!mailbox) throw accessError(404, "No such mailbox", "NOT_FOUND")
  const contact = await upsertContact(input.to)
  const others = copies(mailbox, contact.email, input)
  await refuseBlocked(contact.email, ...others.cc, ...others.bcc)

  const now = new Date()
  const id = crypto.randomUUID()
  const conversationId = crypto.randomUUID()
  const text = withSignature(input.text, mailbox.signature, input.signed)
  await db.batch([
    db.insert(conversations).values({ id: conversationId, mailboxId: mailbox.id, contactId: contact.id, subject: input.subject, preview: previewOf(text), assigneeId: caller.userId, lastMessageAt: now }),
    db.insert(messages).values({ id, conversationId, mailboxId: mailbox.id, direction: "out", authorId: caller.userId, toEmail: contact.email, ...others, text, threadToken: newToken(), ...starting(input.hold, now), createdAt: now }),
    allowSender(contact.email),
  ])
  await send(id, input.hold)
  return conversationId
}

/** Sends a failed mail again. Not one with an unknown outcome: that one may have arrived. */
export const retry = async (_caller: Caller, conversationId: string, messageId: string) => {
  const [message] = await db
    .select({ to: messages.toEmail, cc: messages.cc, bcc: messages.bcc })
    .from(messages)
    .where(and(eq(messages.id, messageId), eq(messages.conversationId, conversationId)))
  if (!message) throw accessError(404, "No such message", "NOT_FOUND")
  await refuseBlocked(message.to!, ...message.cc, ...message.bcc)
  // Two clicks: only the first finds it failed.
  const claimed = await db
    .update(messages)
    .set({ status: "sending", error: null })
    .where(and(eq(messages.id, messageId), eq(messages.status, "failed")))
    .returning({ id: messages.id })
  if (claimed.length) await deliver(messageId)
}
