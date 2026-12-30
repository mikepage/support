// Taking a mail back in the seconds before it goes out. It waits as `queued`
// (lib/mail/outbound.ts); whoever wrote it gets their text back to go on with.
import { and, db, desc, eq, sql } from "void/db"
import { attachments, conversations, conversationTags, mailboxes, messages, notifications, writers } from "../../db/schema.ts"
import { accessError, notFound } from "../errors.ts"
import type { Caller } from "../roles.ts"
import { dropFiles, returnUploads } from "../uploads.ts"
import { previewOf, withoutSignature } from "./format.ts"

export const undo = async (m: Caller, id: string) => {
  const [row] = await db
    .select({ message: messages, subject: conversations.subject, signature: mailboxes.signature })
    .from(messages)
    .innerJoin(conversations, eq(conversations.id, messages.conversationId))
    .innerJoin(mailboxes, eq(mailboxes.id, messages.mailboxId))
    .where(and(eq(messages.id, id), eq(messages.authorId, m.userId)))
  if (!row) throw notFound("No such message")
  const { message, subject, signature } = row
  const { conversationId } = message
  // Taken from the queue first: from here on it can't go out. Should the rest
  // fail, it is there as "Not sent".
  const taken = await db.update(messages).set({ status: "failed", sendAt: null }).where(and(eq(messages.id, id), eq(messages.status, "queued"))).returning({ id: messages.id })
  if (!taken.length) throw accessError(409, "This mail is on its way already.", "ALREADY_SENT")

  const files = await db.select().from(attachments).where(eq(attachments.messageId, id))
  // A forwarded mail shares its files with the original.
  if (!message.forwardOf) await returnUploads(m, files)
  await db.batch([db.delete(attachments).where(eq(attachments.messageId, id)), db.delete(messages).where(eq(messages.id, id))])
  if (!message.forwardOf) await dropFiles(files)

  const left = await db.select({ direction: messages.direction, text: messages.text, createdAt: messages.createdAt }).from(messages).where(eq(messages.conversationId, conversationId)).orderBy(desc(messages.createdAt), desc(messages.id))
  const here = eq(conversations.id, conversationId)
  const last = left[0]
  if (last) {
    // Back in the list where it was; "Send and close" had closed it.
    await db
      .update(conversations)
      .set({ preview: previewOf(last.text), lastMessageAt: last.createdAt, status: sql`CASE WHEN ${conversations.status} = 'closed' THEN 'open' ELSE ${conversations.status} END` })
      .where(here)
  } else {
    // A new mail to someone: without it there is no conversation.
    await db.batch([
      db.delete(notifications).where(eq(notifications.conversationId, conversationId)),
      db.delete(conversationTags).where(eq(conversationTags.conversationId, conversationId)),
      db.delete(writers).where(eq(writers.conversationId, conversationId)),
      db.delete(conversations).where(here),
    ])
  }
  const text = withoutSignature(message.text, signature)
  return {
    kind: message.forwardOf ? ("forward" as const) : left.some((x) => x.direction !== "note") ? ("reply" as const) : ("compose" as const),
    forwardOf: message.forwardOf,
    mailboxId: message.mailboxId,
    to: message.toEmail!,
    cc: message.cc,
    bcc: message.bcc,
    subject,
    text,
    signed: !signature || text !== message.text,
    files: message.forwardOf ? [] : files.map((f) => ({ id: f.id, filename: f.filename, size: f.size })),
    withFiles: files.some((f) => !f.contentId),
  }
}
export type Undone = Awaited<ReturnType<typeof undo>>
