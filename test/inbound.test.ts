// The email handler on a local database, for what the local mail endpoint
// won't deliver (test/harness.ts): a mail without a Message-ID, or no mail.
import { afterAll, beforeAll, expect, it } from "vitest"
import { db } from "void/db"
import { createMessageProxy } from "void/email"
import { createTestEnv, type TestEnv } from "void/testing"
import { mailboxes, messages } from "../db/schema.ts"
import handler from "../email/_default.ts"
import { mail } from "./mails.ts"

let t: TestEnv
beforeAll(async () => {
  t = await createTestEnv()
  await t.run(() => db.insert(mailboxes).values({ id: "m", address: "s@x.example", inboundAddress: "s@x.example", name: "S" }))
})
afterAll(() => t?.dispose())

const receive = (text: string) =>
  t.run(async () => {
    const raw = new TextEncoder().encode(text)
    let refused: string | null = null
    const { message } = createMessageProxy({ from: "ada@customer.example", to: "s@x.example", headers: {}, raw, rawSize: raw.length })
    message.setReject = (reason: string) => void (refused = reason)
    await (handler as unknown as (m: typeof message, env: unknown, ctx: unknown) => Promise<void>)(message, {}, {})
    return { refused, stored: await db.$count(messages) }
  })

it("stores a mail without a Message-ID once", async () => {
  const text = mail({ id: null, subject: "No id" })
  expect(await receive(text)).toEqual({ refused: null, stored: 1 })
  expect(await receive(text)).toEqual({ refused: null, stored: 1 })
  expect(await receive(mail({ id: null, subject: "Another" }))).toEqual({ refused: null, stored: 2 })
})
