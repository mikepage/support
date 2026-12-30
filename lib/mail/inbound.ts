// A received mail becomes a message in a conversation, or a mark on the mail
// it says bounced. email/_default.ts calls this for every mail.
//
// After EmailFlare's email handler (https://github.com/0xdps/emailflare),
// Elastic License 2.0: lib/mail/LICENSE.emailflare. Changed: mail to an
// unknown address is refused, a mail and its attachments are stored in one
// transaction, the contact is who an answer goes to (Reply-To, else From)
// rather than the envelope's sender, a header only finds conversations of the
// same mailbox, a bounce is shown in its conversation, and a subject alone
// never finds a conversation from the chat widget.
import { and, db, desc, eq, gte, inArray, isNull, or, sql } from "void/db"
import type { ParsedEmail } from "void/email"
import { storage } from "void/storage"
import { attachments, contacts, conversations, mailboxes, messages } from "../../db/schema.ts"
import { linkContact } from "../companies.ts"
import { classifyBounce, extractReason, extractRecipient, isBounce, isComplaint } from "./bounce.ts"
import { htmlToText, previewOf } from "./format.ts"
import { othersOn } from "./recipients.ts"
import { answeredIds, bareSubject, isReplySubject, messageIdOf, parseRecipient, referencesFor } from "./threading.ts"

const day = 24 * 60 * 60 * 1000
/** A D1 row holds 2 MB: larger bodies go to R2, with the start of the text in the row for search. */
const largeBody = 512 * 1024
const searchable = 20_000
const softBounceLimit = 3

export type Received = { result: "stored"; conversationId: string; messageId: string; isNew: boolean } | { result: "duplicate" } | { result: "bounce" } | { result: "unknown-mailbox" }

/** A body kept in R2. */
export interface StoredBody {
  text: string
  html: string | null
}

// Logs are kept by Workers Observability, so addresses stay out of them.
const mask = (address: string) => `${address.slice(0, 1)}***@${address.split("@")[1] ?? ""}`

const addressOf = (list: ParsedEmail["replyTo"]) => list?.find((a) => a.address?.includes("@"))

const bytesOf = (content: ArrayBuffer | Uint8Array | string) => (typeof content === "string" ? new TextEncoder().encode(content) : new Uint8Array(content))

/** The contact with this address, made when there is none. A name fills an empty one. */
export const upsertContact = async (email: string, name?: string | null) => {
  const [row] = await db
    .insert(contacts)
    .values({ email: email.trim().toLowerCase(), name: name?.trim() || null })
    .onConflictDoUpdate({ target: contacts.email, set: { name: sql`coalesce(${contacts.name}, excluded.name)` } })
    .returning()
  // The mail matters more than the company: the cron tries again (crons/companies.ts).
  await linkContact(row!).catch((error: Error) => console.error(JSON.stringify({ type: "company-link-failed", reason: error.message.slice(0, 300) })))
  return row!
}

/** For an update: open again, but what is in Spam stays there. */
export const openAgain = sql<"open" | "spam">`CASE WHEN ${conversations.status} = 'spam' THEN 'spam' ELSE 'open' END`

/** One recipient's copy of a mail. `authentic` and `fallbackId` (for a mail without a Message-ID) come from email/_default.ts. */
export interface Envelope {
  from: string
  to: string
  authentic: boolean
  fallbackId: string
}

export const receive = async (envelope: Envelope, mail: ParsedEmail): Promise<Received> => {
  const now = new Date()
  const { mailbox: address, token } = parseRecipient(envelope.to)
  const [mailbox] = await db.select().from(mailboxes).where(or(eq(mailboxes.inboundAddress, address), eq(mailboxes.address, address))).limit(1)
  if (!mailbox) return { result: "unknown-mailbox" }

  const header = (name: string) => mail.headers.filter((h) => h.key.toLowerCase() === name).map((h) => h.value)
  const report = reportOf(mail)
  if (report && (await recordReport(report, reportText(mail), envelope.authentic, now))) return { result: "bounce" }

  const messageId = messageIdOf(mail.messageId) ?? messageIdOf(envelope.fallbackId)!
  const seen = async () => (await db.$count(messages, and(eq(messages.mailboxId, mailbox.id), eq(messages.messageId, messageId)))) > 0
  if (await seen()) return { result: "duplicate" }

  // An answer goes to Reply-To when there is one: a website's contact form
  // sends as itself, with the visitor there.
  const from = { email: (mail.from?.address || envelope.from).toLowerCase(), name: mail.from?.name || null }
  const answer = addressOf(mail.replyTo)
  const answerTo = answer?.address?.toLowerCase() ?? from.email
  const contact = await upsertContact(answerTo, answerTo === from.email ? from.name : answer?.name)

  const subject = mail.subject?.trim().slice(0, 500) || "(no subject)"
  const found = await findConversation({ mailboxId: mailbox.id, contactId: contact.id, token, mail, subject })
  const conversationId = found ?? crypto.randomUUID()
  // Only their own: someone in Cc must not take another customer's conversation to Spam.
  const spam = contact.spam && (!found || (await db.$count(conversations, and(eq(conversations.id, found), eq(conversations.contactId, contact.id)))) > 0)

  // Every mailbox of ours: each gets its own copy, and answering one would send mail in a circle.
  const ours = (await db.select({ address: mailboxes.address, inbound: mailboxes.inboundAddress }).from(mailboxes)).flatMap((m) => [m.address, m.inbound])
  const cc = othersOn([mail.to, mail.cc], [answerTo, from.email, ...ours])

  const html = mail.html?.trim() ? mail.html : null
  const text = mail.text?.trim() ? mail.text.trim() : htmlToText(html)
  const id = crypto.randomUUID()
  const large = text.length + (html?.length ?? 0) > largeBody
  const bodyKey = large ? `bodies/${id}.json` : null
  // An out-of-office answer joins its conversation without opening it again.
  const automatic = header("auto-submitted").some((v) => /^auto-/i.test(v.trim()))

  // Nobody reads an answer to these, or it starts two machines writing to each other.
  const machine =
    automatic ||
    Boolean(report) ||
    header("precedence").some((v) => /bulk|junk|list/i.test(v)) ||
    ["list-id", "list-unsubscribe", "x-auto-response-suppress", "feedback-id"].some((name) => header(name).length) ||
    /^(no-?reply|do-?not-?reply|mailer-daemon|postmaster|bounces?)\b/i.test(answerTo)

  const files = (mail.attachments ?? []).map((file) => {
    const content = bytesOf(file.content)
    const fileId = crypto.randomUUID()
    return {
      content,
      row: {
        id: fileId,
        messageId: id,
        filename: file.filename?.slice(0, 200) || "attachment",
        contentType: file.mimeType || "application/octet-stream",
        size: content.byteLength,
        key: `attachments/${id}/${fileId}`,
        contentId: file.contentId?.replace(/^<|>$/g, "") || null,
      },
    }
  })

  const keys = [...files.map((f) => f.row.key), ...(bodyKey ? [bodyKey] : [])]
  try {
    if (bodyKey) await storage.put(bodyKey, JSON.stringify({ text, html } satisfies StoredBody))
    for (const { content, row } of files) await storage.put(row.key, content, { httpMetadata: { contentType: "application/octet-stream" } })

    const preview = previewOf(text)
    await db.batch([
      found
        ? db
            .update(conversations)
            .set({ preview, unread: true, lastMessageAt: now, ...(automatic ? {} : { status: spam ? ("spam" as const) : openAgain, snoozedUntil: null }) })
            .where(eq(conversations.id, conversationId))
        : db.insert(conversations).values({ id: conversationId, mailboxId: mailbox.id, contactId: contact.id, subject, preview, unread: true, lastMessageAt: now, status: spam ? "spam" : "open" }),
      db.insert(messages).values({
        id,
        conversationId,
        mailboxId: mailbox.id,
        direction: "in",
        fromEmail: from.email,
        fromName: from.name,
        replyTo: answerTo === from.email ? null : answerTo,
        toEmail: mailbox.address,
        cc,
        text: large ? text.slice(0, searchable) : text,
        html: large ? null : html,
        bodyKey,
        messageId,
        references: referencesFor(mail.references, messageId),
        authentic: envelope.authentic,
        automatic: machine,
        createdAt: now,
      }),
      ...files.map((f) => db.insert(attachments).values(f.row)),
    ])
  } catch (error) {
    if (keys.length) await storage.delete(keys)
    // Two deliveries at once: the other one stored it.
    if (await seen()) return { result: "duplicate" }
    throw error
  }
  return { result: "stored", conversationId, messageId: id, isNew: !found }
}

/** The token in the address, then the headers, then a "Re:" with the subject of a recent conversation with this contact. */
const findConversation = async (q: { mailboxId: string; contactId: string; token: string | null; mail: ParsedEmail; subject: string }): Promise<string | null> => {
  if (q.token) {
    const [sent] = await db
      .select({ id: messages.conversationId })
      .from(messages)
      .where(and(eq(messages.threadToken, q.token), eq(messages.mailboxId, q.mailboxId)))
      .limit(1)
    if (sent) return sent.id
  }

  const ids = answeredIds(q.mail.inReplyTo, q.mail.references)
  if (ids.length) {
    const rows = await db
      .select({ id: messages.conversationId, messageId: messages.messageId })
      .from(messages)
      .where(and(eq(messages.mailboxId, q.mailboxId), inArray(messages.messageId, ids)))
    const nearest = ids.map((id) => rows.find((r) => r.messageId === id)).find(Boolean)
    if (nearest) return nearest.id
  }

  const bare = bareSubject(q.subject)
  if (!isReplySubject(q.subject) || !bare) return null
  const recent = await db
    .select({ id: conversations.id, subject: conversations.subject })
    .from(conversations)
    // Not one from the chat widget: whoever started it chose the subject, and may not be this contact.
    .where(and(eq(conversations.contactId, q.contactId), eq(conversations.mailboxId, q.mailboxId), isNull(conversations.website)))
    .orderBy(desc(conversations.lastMessageAt))
    .limit(10)
  return recent.find((c) => bareSubject(c.subject) === bare)?.id ?? null
}

type Report = "bounced" | "complained"

const reportOf = (mail: ParsedEmail): Report | null => (isBounce(mail) ? "bounced" : isComplaint(mail) ? "complained" : null)

/** The mail's text with the machine-readable parts of a bounce (DSN) or complaint (ARF), which are attachments. */
const reportText = (mail: ParsedEmail) =>
  [
    mail.text ?? "",
    mail.html ?? "",
    ...(mail.attachments ?? []).filter((a) => /^message\/(delivery-status|feedback-report)/i.test(a.mimeType ?? "")).map((a) => new TextDecoder().decode(bytesOf(a.content))),
  ].join("\n")

/**
 * A bounce or complaint that came as a mail. (Those about mail
 * we sent come as events: lib/mail/events.ts.) False when it can't be
 * checked: then it is an ordinary mail, for a person to look at. Anyone can
 * send something that looks like a bounce, so it counts only from a sender
 * that passed its checks, for an address we mailed recently.
 */
const recordReport = async (kind: Report, content: string, authentic: boolean, now: Date): Promise<boolean> => {
  const recipient = authentic ? extractRecipient(content) : null
  if (!recipient) return false
  const [sent] = await db
    .select({ id: messages.id })
    .from(messages)
    .where(and(eq(messages.toEmail, recipient), eq(messages.direction, "out"), inArray(messages.status, ["sent", "unknown"]), gte(messages.createdAt, new Date(now.getTime() - (kind === "bounced" ? 7 : 30) * day))))
    .orderBy(desc(messages.createdAt))
    .limit(1)
  if (!sent) return false
  await markReported(sent.id, kind === "complained" ? { kind } : { kind, hard: classifyBounce(content) !== "soft", reason: extractReason(content) })
  return true
}

/** The recipient, when they got a copy; null when the mail was to them. */
const copyOf = async (messageId: string, recipient: string | undefined) => {
  if (!recipient) return null
  const [m] = await db.select({ to: messages.toEmail }).from(messages).where(eq(messages.id, messageId))
  return m?.to === recipient ? null : recipient
}

/**
 * Marks a sent mail as bounced or reported as spam, opens its conversation
 * again, and blocks the address when more mail makes no sense: a hard bounce,
 * a complaint, or three soft bounces in 30 days. `recipient`: who it was about,
 * when that may be someone in Cc or Bcc.
 */
export const markReported = async (messageId: string, report: { kind: "complained" } | { kind: "bounced"; hard: boolean; reason: string | null }, recipient?: string) => {
  const copy = await copyOf(messageId, recipient)
  const [sent] = await db
    .update(messages)
    .set({ status: report.kind, error: [copy, report.kind === "bounced" ? report.reason : null].filter(Boolean).join(": ").slice(0, 500) || null })
    // Events repeat: only the first one counts.
    .where(and(eq(messages.id, messageId), eq(messages.direction, "out"), inArray(messages.status, ["sending", "sent", "unknown"])))
    .returning({ conversationId: messages.conversationId, to: messages.toEmail })
  if (copy && ((report.kind === "bounced" && report.hard) || report.kind === "complained")) {
    const blocked = report.kind === "complained" ? "complaint" : "hard_bounce"
    await db.insert(contacts).values({ email: copy, blocked }).onConflictDoUpdate({ target: contacts.email, set: { blocked } })
  }
  if (!sent?.to) return
  await db.update(conversations).set({ status: openAgain, snoozedUntil: null, unread: true }).where(eq(conversations.id, sent.conversationId))
  if (copy) return

  let blocked: "hard_bounce" | "soft_bounce" | "complaint" | null = report.kind === "complained" ? "complaint" : report.hard ? "hard_bounce" : null
  if (!blocked) {
    const bounces = await db.$count(messages, and(eq(messages.toEmail, sent.to), eq(messages.status, "bounced"), gte(messages.createdAt, new Date(Date.now() - 30 * day))))
    if (bounces >= softBounceLimit) blocked = "soft_bounce"
  }
  if (blocked) await db.update(contacts).set({ blocked }).where(eq(contacts.email, sent.to))
  console.info(JSON.stringify({ type: "mail-report", kind: report.kind, blocked, to: mask(sent.to) }))
}
