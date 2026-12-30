// An import (lib/import), a page per message: each page that has a next one
// sends the message for it.
import { defineQueue } from "void"
import { queues } from "void/queues"
import { failImport, importPage } from "../lib/import/index.ts"
import { SlowDown } from "../lib/import/source.ts"

export const maxBatchSize = 1
export const maxConcurrency = 1
// Waiting for a rate limit is a retry too.
export const maxRetries = 20

export default defineQueue<{ id: string }>(async (batch) => {
  for (const message of batch.messages) {
    const { id } = message.body
    try {
      if (await importPage(id)) await queues.imports.send({ id })
      message.ack()
    } catch (error) {
      const wait = error instanceof SlowDown ? error.seconds : 30
      // Three tries for an error, all of them for a tool that asks to wait.
      if (message.attempts > (error instanceof SlowDown ? 20 : 3)) {
        await failImport(id, (error as Error).message)
        message.ack()
      } else message.retry({ delaySeconds: wait })
    }
  }
})
