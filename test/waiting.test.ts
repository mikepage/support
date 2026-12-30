// Rules for mail that waits too long, on a local database (crons/rules.ts).
import { afterAll, beforeAll, beforeEach, expect, it } from "vitest"
import { readFileSync } from "node:fs"
import { db, eq } from "void/db"
import { createTestEnv, type TestEnv } from "void/testing"
import { cron } from "../crons/rules.ts"
import { contacts, conversations, conversationTags, mailboxes, messages, rules } from "../db/schema.ts"
import { runWaitingRules } from "../lib/rules.ts"

let t: TestEnv
beforeAll(async () => {
  t = await createTestEnv()
})
beforeEach(() => t.reset())
afterAll(() => t?.dispose())

const hour = 3_600_000
const start = new Date("2026-12-21T09:00:00Z").getTime()
const at = (hours: number) => new Date(start + hours * hour)
type Message = typeof messages.$inferInsert

/** A 4-hour rule since `start`, and a conversation with a mail at that moment. */
const setUp = async (first: Partial<Message> = {}) => {
  await db.insert(mailboxes).values({ id: "m", address: "s@x.example", inboundAddress: "s@x.example", name: "S" })
  await db.insert(contacts).values({ id: "p", email: "ada@x.example" })
  await db.insert(conversations).values({ id: "c", mailboxId: "m", contactId: "p", subject: "Hi", lastMessageAt: at(0) })
  await db.insert(rules).values({ id: "r", name: "Late", position: 1, activeFrom: at(0), trigger: "waiting", hours: 4, conditions: [], actions: [{ type: "tag", value: "late" }] })
  await say({ direction: "in", createdAt: at(0), ...first })
}
const say = (m: Partial<Message> & Pick<Message, "direction" | "createdAt">) => db.insert(messages).values({ conversationId: "c", mailboxId: "m", ...m })
/** Whether the rule put its tag on at that moment. */
const fires = async (hours: number) => {
  await db.delete(conversationTags)
  await runWaitingRules(at(hours))
  return (await db.$count(conversationTags)) > 0
}

it("fires once after the hours have passed, and again only after a new wait", () =>
  t.run(async () => {
    await setUp()
    expect([await fires(3.9), await fires(4), await fires(5)]).toEqual([false, true, false])
    // Asking again is the same wait.
    await say({ direction: "in", createdAt: at(6) })
    expect(await fires(11)).toBe(false)
    await say({ direction: "out", status: "sent", createdAt: at(12) })
    await say({ direction: "in", createdAt: at(13) })
    expect([await fires(16), await fires(17.5)]).toEqual([false, true])
  }))

it("takes a sent answer as one, not a note, a failed or forwarded mail or an automatic answer", () =>
  t.run(async () => {
    await setUp()
    await say({ direction: "note", createdAt: at(1) })
    await say({ direction: "out", status: "failed", createdAt: at(1) })
    await say({ direction: "out", status: "sent", forwardOf: "x", createdAt: at(1) })
    await say({ direction: "out", status: "sent", automatic: true, createdAt: at(1) })
    expect(await fires(5)).toBe(true)
  }))

it("leaves answered, closed, snoozed, imported and older mail alone", () =>
  t.run(async () => {
    await setUp()
    await db.update(conversations).set({ status: "closed" })
    expect(await fires(5)).toBe(false)
    await db.update(conversations).set({ status: "snoozed", snoozedUntil: at(8) })
    expect(await fires(5)).toBe(false)
    await db.update(conversations).set({ status: "open", snoozedUntil: null })
    await db.update(rules).set({ activeFrom: at(1) })
    expect(await fires(5)).toBe(false)
    await db.update(rules).set({ activeFrom: null })
    expect(await fires(5)).toBe(false)
    await db.update(rules).set({ activeFrom: at(0) })
    await db.update(messages).set({ externalId: "zendesk:1" })
    expect(await fires(5)).toBe(false)
    await db.update(messages).set({ externalId: null })
    const [answer] = await say({ direction: "out", status: "sent", createdAt: at(1) }).returning({ id: messages.id })
    expect(await fires(5)).toBe(false)
    await db.delete(messages).where(eq(messages.id, answer!.id))
    expect(await fires(5)).toBe(true)
  }))

it("has its schedule in the deployed Worker too", () => {
  expect(JSON.parse(readFileSync("dist/ssr/wrangler.json", "utf8")).triggers.crons).toContain(cron)
})
