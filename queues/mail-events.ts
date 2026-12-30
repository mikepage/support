// Bounces, complaints and refusals of mail we sent. Cloudflare puts them on
// this queue once the sending domain is subscribed to it (README).
import { defineQueue } from "void"
import { recordEvent, type MailEvent } from "../lib/mail/events.ts"

export const maxBatchSize = 10
export const maxRetries = 3

export default defineQueue<MailEvent>(async (batch) => {
  for (const message of batch.messages) {
    // A bounce can be here before the send is written down: one more look.
    if ((await recordEvent(message.body)) || message.attempts > 1) message.ack()
    else message.retry({ delaySeconds: 30 })
  }
})
