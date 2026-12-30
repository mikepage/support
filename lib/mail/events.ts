// What became of mail we sent, from Cloudflare's Email Sending events
// (queues/mail-events.ts).
import { and, db, eq } from "void/db"
import { messages } from "../../db/schema.ts"
import { markReported } from "./inbound.ts"
import { messageIdOf } from "./threading.ts"

export interface MailEvent {
  type: string
  payload: {
    messageId: string
    recipient: string
    bounce?: { type: "hard" | "soft"; reason?: string }
    rejection?: { reason?: string; party?: string; detail?: string }
    failure?: { reason?: string }
  }
}

/** False when we don't know the mail: another app's on the same domain, or one whose send is still being written down. */
export const recordEvent = async ({ type, payload }: MailEvent): Promise<boolean> => {
  const kind = type.replace("cf.email.sending.message.", "")
  // Delivered, or tried again later.
  if (!["bounced", "complained", "rejected", "failed"].includes(kind)) return true
  const [sent] = await db
    .select({ id: messages.id, to: messages.toEmail, cc: messages.cc, bcc: messages.bcc })
    .from(messages)
    .where(and(eq(messages.messageId, messageIdOf(payload.messageId)!), eq(messages.direction, "out")))
    .limit(1)
  const recipient = payload.recipient.toLowerCase()
  if (!sent || ![sent.to, ...sent.cc, ...sent.bcc].includes(recipient)) return false
  if (kind === "complained") await markReported(sent.id, { kind }, recipient)
  else {
    const { bounce, rejection, failure } = payload
    await markReported(sent.id, { kind: "bounced", hard: bounce?.type === "hard" || (rejection?.reason === "suppressed" && rejection.party !== "sender"), reason: bounce?.reason ?? rejection?.detail ?? rejection?.reason ?? failure?.reason ?? null }, recipient)
  }
  return true
}
