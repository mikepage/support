// The mail about what someone hasn't read (crons/notifications.ts), on a local database.
import { readFileSync } from "node:fs"
import { afterAll, beforeAll, beforeEach, expect, it } from "vitest"
import { db, sql } from "void/db"
import { createTestEnv, type TestEnv } from "void/testing"
import { cron } from "../crons/notifications.ts"
import { contacts, conversations, mailboxes, notifications, preferences } from "../db/schema.ts"
import { mailUnread } from "../lib/notifications.ts"
import { fake } from "./fake.ts"

let t: TestEnv
beforeAll(async () => {
  t = await createTestEnv({ vars: { MAIL_API_URL: `${await fake.start()}/send-mail`, APP_URL: "https://inbox.example", MAIL_FROM: "inbox@example.com" } })
})
beforeEach(async () => {
  fake.requests.length = 0
  await t.reset()
})
afterAll(async () => {
  await t?.dispose()
  fake.stop()
})

const start = new Date("2026-12-21T09:00:00Z").getTime()
const at = (minutes: number) => new Date(start + minutes * 60_000)
const setUp = async () => {
  for (const [id, role] of [["sam", "member"], ["kim", "admin"], ["old", "viewer"]]) await db.run(sql`INSERT INTO user (id, name, email, "emailVerified", role, "createdAt", "updatedAt") VALUES (${id}, ${id}, ${`${id}@example.com`}, 1, ${role}, 0, 0)`)
  await db.insert(mailboxes).values({ id: "m", address: "s@x.example", inboundAddress: "s@x.example", name: "S" })
  await db.insert(contacts).values({ id: "p", email: "ada@x.example", name: "Ada Secret" })
  await db.insert(conversations).values({ id: "c", mailboxId: "m", contactId: "p", subject: "Pay at https://evil.example", lastMessageAt: at(0) })
}
const add = (n: Partial<typeof notifications.$inferInsert> & { userId: string }) => db.insert(notifications).values({ conversationId: "c", kind: "mention", actorId: "kim", createdAt: at(0), ...n })

it("goes out once, after ten minutes, with everything in it and nothing of the customer's", () =>
  t.run(async () => {
    await setUp()
    await add({ userId: "sam" })
    await add({ userId: "sam", kind: "answer", actorId: null })
    await add({ userId: "sam", kind: "assigned", actorId: null })
    await mailUnread(at(9))
    expect(fake.sent()).toHaveLength(0)
    await Promise.all([mailUnread(at(10)), mailUnread(at(10))])
    await mailUnread(at(15))
    expect(fake.sent()).toHaveLength(1)
    const [sent] = fake.sent()
    expect(sent).toMatchObject({ to: "sam@example.com", from: { email: "inbox@example.com" }, subject: "3 things for you in the support inbox", headers: { "Auto-Submitted": "auto-generated" } })
    expect(sent.text).toContain("kim named you in a note:\nhttps://inbox.example/inbox/c")
    expect(sent.text).toContain("A rule gave you a conversation:")
    expect(JSON.stringify(sent)).not.toMatch(/evil|Ada|ada@/)
  }))

it("skips what is read, old, or not wanted, and people who may no longer answer", () =>
  t.run(async () => {
    await setUp()
    await add({ userId: "sam", readAt: at(1) })
    await add({ userId: "sam", createdAt: at(-60 * 25) })
    await add({ userId: "old" })
    await add({ userId: "gone" })
    await db.insert(preferences).values({ userId: "kim", mail: false })
    await add({ userId: "kim", actorId: "sam" })
    await mailUnread(at(10))
    expect(fake.sent()).toHaveLength(0)
  }))

it("has its schedule in the deployed Worker too", () => {
  expect(JSON.parse(readFileSync("dist/ssr/wrangler.json", "utf8")).triggers.crons).toContain(cron)
})
