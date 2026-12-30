// The Reports page's numbers, from conversations with known times.
import { beforeAll, describe, expect, it } from "vitest"
import { addUser, call, owner, rows, visible } from "./harness.ts"

const minute = 60_000
const hour = 60 * minute
const day = 24 * hour
const now = Date.now()
const ago = (ms: number) => now - ms

type Message = { at: number; direction: "in" | "out" | "note"; status?: string; automatic?: number }
const received = (at: number): Message => ({ at, direction: "in" })
const sent = (at: number, status = "sent"): Message => ({ at, direction: "out", status })
const note = (at: number): Message => ({ at, direction: "note" })

let n = 0
/** A conversation that starts with its first message, as lib/mail stores one. */
const conversation = async (mailbox: string, messages: Message[], o: { status?: string; snoozedUntil?: number; imported?: boolean } = {}) => {
  const id = `c${++n}`
  const times = messages.map((m) => m.at)
  await rows(
    "INSERT INTO conversations (id, mailbox_id, contact_id, subject, status, snoozed_until, last_message_at, external_id, created_at) VALUES (?, ?, 'contact', 'Secret subject', ?, ?, ?, ?, ?)",
    id, mailbox, o.status ?? "open", o.snoozedUntil ?? null, Math.max(...times), o.imported ? `zendesk:${id}` : null, Math.min(...times),
  )
  for (const m of messages) await rows("INSERT INTO messages (id, conversation_id, mailbox_id, direction, status, automatic, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)", `m${++n}`, id, mailbox, m.direction, m.status ?? null, m.automatic ?? 0, m.at)
}

let cookie: string
/** The four numbers as the page shows them, in its order. */
const report = async (query = "", as = cookie) => {
  const page = await call(`/reports${query}`, { cookie: as })
  expect(page.status).toBe(200)
  return [...page.text.matchAll(/data-stat=[^>]*>([^<]*)</g)].map((m) => m[1])
}

beforeAll(async () => {
  cookie = (await owner()).cookie
  for (const [id, name] of [["support", "Support"], ["billing", "Billing"], ["quiet", "Quiet"]]) await rows("INSERT INTO mailboxes (id, address, inbound_address, name, created_at) VALUES (?, ?, ?, ?, ?)", id, `${id}@example.com`, `${id}@example.com`, name, now)
  await rows("INSERT INTO contacts (id, email, name, created_at) VALUES ('contact', 'ada@customer.example', 'Ada Secret', ?)", now)

  // First answers after 1 h, 2 h and 30 h in the last week.
  await conversation("support", [received(ago(2 * day)), note(ago(2 * day - 5 * minute)), sent(ago(2 * day - hour)), sent(ago(day))])
  await conversation("support", [received(ago(3 * day)), sent(ago(3 * day - minute), "failed"), sent(ago(3 * day - 2 * minute), "bounced"), sent(ago(3 * day - 2 * hour))], { status: "closed" })
  await conversation("billing", [received(ago(4 * day)), sent(ago(4 * day - 30 * hour))])
  // Came in before the week, first answered in it, after 5 days.
  await conversation("billing", [received(ago(8 * day)), sent(ago(3 * day))])
  // Answered after 10 min, 20 days ago; and after 20 min, 60 days ago.
  await conversation("support", [received(ago(20 * day)), sent(ago(20 * day - 10 * minute))])
  await conversation("support", [received(ago(60 * day)), sent(ago(60 * day - 20 * minute))])
  // Imported, with an answer after 1 min: not in the times.
  await conversation("support", [received(ago(5 * day)), sent(ago(5 * day - minute))], { imported: true })
  // Started by us: its first mail isn't an answer.
  await conversation("support", [sent(ago(day))])

  // Waiting: a note is no answer, nor is a failed one or one from a rule; snoozed and long ago count.
  await conversation("support", [received(ago(hour)), note(ago(30 * minute)), { ...sent(ago(50 * minute)), automatic: 1 }])
  await conversation("support", [received(ago(6 * hour)), sent(ago(5 * hour), "failed")])
  await conversation("billing", [received(ago(100 * day))], { status: "snoozed", snoozedUntil: now + day })
  // Not waiting: closed without an answer.
  await conversation("billing", [received(ago(2 * hour))], { status: "closed" })
})

describe("the Reports page", () => {
  it("counts the last 7 days unless asked otherwise", async () => {
    // Times: 1 h, 2 h, 30 h and 120 h, so the median is 16 h.
    expect(await report()).toEqual(["8", "6", "16 h 0 min", "3"])
    expect(await report("?days=7")).toEqual(await report())
  })

  it("goes back 30 and 90 days", async () => {
    // With 10 min: the middle of five.
    expect(await report("?days=30")).toEqual(["10", "7", "2 h 0 min", "3"])
    // With 20 min too: between 1 h and 2 h.
    expect(await report("?days=90")).toEqual(["11", "8", "1 h 30 min", "3"])
  })

  it("filters by mailbox", async () => {
    expect(await report("?mailbox=support")).toEqual(["6", "4", "1 h 30 min", "2"])
    // 30 h and 120 h.
    expect(await report("?mailbox=billing")).toEqual(["2", "2", "3 d 3 h", "1"])
    expect(await report("?mailbox=quiet")).toEqual(["0", "0", "–", "0"])
  })

  it("falls back to 7 days and all mailboxes for anything else in the URL", async () => {
    expect(await report("?days=365&mailbox=nope")).toEqual(await report())
    expect(await report("?days=x")).toEqual(await report())
  })

  it("is for everyone with a role, and shows no customer", async () => {
    const viewer = await addUser("reports-viewer@example.com", "viewer")
    expect(await report("", viewer.cookie)).toEqual(await report())
    expect((await call("/reports")).headers.get("location")).toBe("/sign-in?next=%2Freports")
    const { text } = await call("/reports", { cookie })
    expect(text).not.toMatch(/Ada Secret|ada@customer|Secret subject/)
  })

  it("speaks Dutch", async () => {
    const page = visible((await call("/reports", { cookie: `${cookie}; locale=nl` })).text)
    expect(page).toContain("Tijd tot eerste antwoord")
    expect(page).toContain("16 u 0 min")
  })
})
