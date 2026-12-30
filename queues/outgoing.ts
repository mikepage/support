// A mail that waited a few seconds, so its writer could take it back
// (lib/mail/undo.ts). The same message twice sends one mail.
import { defineQueue } from "void"
import { sendQueued } from "../lib/mail/outbound.ts"

// One at a time: a batch would wait for more to come.
export const maxBatchSize = 1
export const maxRetries = 3

export default defineQueue<{ id: string }>(async (batch) => {
  for (const message of batch.messages) await sendQueued(message.body.id)
})
