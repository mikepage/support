// Rules on the built Worker: what a received mail sets off, and who may change them.
import { beforeAll, beforeEach, describe, expect, it } from "vitest"
import { fits, inOfficeHours, type Facts } from "../lib/rule-match.ts"
import type { RuleCondition } from "../lib/schemas.ts"
import { fake } from "./fake.ts"
import { addUser, call, owner, rows, visible } from "./harness.ts"
import { act, deliver, last, mail } from "./mails.ts"

let cookie: string
let ownerId: string
let sam: { cookie: string; id: string }
let savedReply: string
beforeAll(async () => {
  ;({ cookie, id: ownerId } = await owner())
  sam = await addUser("sam@example.com", "member")
  await act("/mailboxes?create", { address: "support@example.com", inboundAddress: "support@in.example.com", name: "Support", signature: "Team Support" }, cookie)
  await act("/replies?create", { title: "Received", body: "We got your mail." }, cookie)
  savedReply = (await rows("SELECT id FROM saved_replies"))[0].id
})
beforeEach(async () => {
  fake.requests.length = 0
  fake.sendErrors.length = 0
  for (const { id } of await rows("SELECT id FROM rules")) await act("/rules?delete", { id }, cookie)
})

const rule = async (input: object, as = cookie) => {
  const res = await act("/rules?create", { name: "Rule", trigger: "new", match: "all", conditions: [], last: false, ...input }, as)
  return { status: res.status, id: (await rows("SELECT id FROM rules ORDER BY position DESC LIMIT 1"))[0]?.id as string }
}
const subjectHas = (value: string) => [{ field: "subject", op: "contains", value }]
let n = 0
/** Someone new, so the answers of one test don't count in the next. */
const someone = () => `Bo <bo${++n}@customer.example>`
const receive = async (o: Parameters<typeof mail>[0] = {}, envelope: Parameters<typeof deliver>[1] = {}) => {
  const from = o.from ?? someone()
  expect((await deliver(mail({ ...o, from }), { from: /<(.*)>/.exec(from)![1]!, ...envelope }))).toEqual(["stored"])
  const { conversation_id: id } = (await rows("SELECT conversation_id FROM messages WHERE direction = 'in' ORDER BY created_at DESC, rowid DESC LIMIT 1"))[0]
  const [c] = await rows("SELECT * FROM conversations WHERE id = ?", id)
  return { ...c, tags: (await rows("SELECT tag FROM conversation_tags WHERE conversation_id = ?", id)).map((r) => r.tag) }
}

describe("a rule", () => {
  it("assigns, tags, notes and closes what fits, and leaves the rest", async () => {
    await rule({ name: "Invoices", conditions: subjectHas("invoice, factuur"), actions: [{ type: "assign", value: sam.id }, { type: "tag", value: "Billing" }, { type: "note", value: "Look in the books" }, { type: "close" }] })
    const id = (await receive({ subject: "Uw FACTUUR van mei" })).id
    expect(await receive({ subject: "Something else" })).toMatchObject({ status: "open", assignee_id: null, tags: [] })
    const [c] = await rows("SELECT * FROM conversations WHERE id = ?", id)
    expect(c).toMatchObject({ status: "closed", assignee_id: sam.id })
    const page = visible((await call(`/inbox/${id}?view=all`, { cookie })).text)
    for (const text of ["Billing", "Look in the books", "Invoices"]) expect(page).toContain(text)
    expect(visible((await call("/rules", { cookie })).text)).toContain("Invoices")
  })

  it("runs for its own moment only, and not while it is off", async () => {
    await rule({ trigger: "reply", actions: [{ type: "tag", value: "again" }] })
    const off = await rule({ actions: [{ type: "tag", value: "off" }] })
    await act("/rules?switch", { id: off.id, on: false }, cookie)
    const from = someone()
    expect((await receive({ subject: "Printer", from })).tags).toEqual([])
    expect((await receive({ subject: "Re: Printer", from })).tags).toEqual(["again"])
  })

  it("runs in order, sees the tags of earlier ones, and can stop the rest", async () => {
    await rule({ actions: [{ type: "tag", value: "one" }] })
    await rule({ conditions: [{ field: "tag", op: "is", value: "ONE" }], actions: [{ type: "tag", value: "two" }], last: true })
    const third = await rule({ actions: [{ type: "tag", value: "three" }] })
    expect((await receive()).tags.sort()).toEqual(["one", "two"])
    await act("/rules?raise", { id: third.id }, cookie)
    expect((await receive()).tags.sort()).toEqual(["one", "three", "two"])
  })

  it("shares conversations out, fewest open first", async () => {
    await rule({ actions: [{ type: "share", people: [ownerId, sam.id] }] })
    const got = []
    for (let i = 0; i < 4; i++) got.push((await receive()).assignee_id)
    expect(got.filter((id) => id === sam.id)).toHaveLength(2)
  })

  it("says when it can't do its work, and does the rest", async () => {
    await rule({ actions: [{ type: "assign", value: "nobody" }, { type: "tag", value: "still" }] })
    expect((await receive()).tags).toEqual(["still"])
    expect(visible((await call("/rules", { cookie })).text)).toContain("Person is gone")
  })
})

describe("an automatic answer", () => {
  it("goes out once a day per person, marked as automatic, and leaves the conversation unread", async () => {
    await rule({ name: "Got it", actions: [{ type: "reply", value: savedReply }] })
    const from = someone()
    expect(await receive({ from, subject: "First" })).toMatchObject({ unread: 1, assignee_id: null, status: "open" })
    await receive({ from, subject: "Second" })
    expect(fake.sent()).toHaveLength(1)
    expect(fake.sent()[0]).toMatchObject({ headers: { "Auto-Submitted": "auto-replied" } })
    expect(JSON.stringify(fake.sent()[0])).toContain("We got your mail.")
  })

  it("never goes to a machine or a sender that may be forged", async () => {
    await rule({ actions: [{ type: "reply", value: savedReply }, { type: "tag", value: "seen" }] })
    for (const o of [{ headers: ["Auto-Submitted: auto-replied"] }, { headers: ["Precedence: bulk"] }, { headers: ["List-Unsubscribe: <https://x.example>"] }, { from: "Shop <no-reply@shop.example>" }]) expect((await receive(o)).tags).toEqual(["seen"])
    await receive({}, { spf: "fail", dkim: "none" })
    expect(fake.sent()).toEqual([])
  })

  it("that fails shows in the conversation and on the Rules page", async () => {
    await rule({ actions: [{ type: "reply", value: savedReply }] })
    fake.sendErrors.push({ code: "E_VALIDATION_ERROR", message: "no" })
    await receive()
    expect(await last()).toMatchObject({ direction: "out", status: "failed" })
    expect(visible((await call("/rules", { cookie })).text)).toContain("Answer not sent")
  })
})

it("lets only owners and admins change rules, and checks them", async () => {
  const actions = [{ type: "close" }]
  expect((await rule({ actions }, sam.cookie)).status).toBe(403)
  const { id } = await rule({ actions })
  for (const [path, body] of [["switch", { id, on: false }], ["raise", { id }], ["delete", { id }], ["update", { id, name: "x", trigger: "new", match: "all", conditions: [], actions }]] as const) expect((await act(`/rules?${path}`, body, sam.cookie)).status).toBe(403)
  expect((await call("/rules", { cookie: sam.cookie })).status).toBe(200)
  const wrong = [{ actions: [] }, { actions, trigger: "waiting" }, { actions, conditions: [{ field: "subject", op: "contains", value: " , " }] }, { actions, conditions: [{ field: "files", op: "contains", value: "x" }] }, { actions: [{ type: "share", people: [] }] }]
  for (const input of wrong) expect((await rule(input)).status).not.toBe(303)
  expect(await rows("SELECT id FROM rules")).toHaveLength(1)
})

describe("conditions", () => {
  const facts: Facts = { sender: ["ada@park.example", "Ada"], subject: "Hello there", body: "A question", mailboxId: "m1", tags: [], files: 1 }
  const now = new Date("2026-12-25T10:00:00Z")
  const check = (match: "all" | "any", ...conditions: [RuleCondition["field"], RuleCondition["op"], string?][]) => fits({ match, conditions: conditions.map(([field, op, value = ""]) => ({ field, op, value })) }, facts, now)

  it("compare without regard to case, and combine", () => {
    expect(check("all", ["sender", "contains", "@PARK.example"], ["subject", "is", "hello there"], ["files", "yes"], ["mailbox", "is", "m1"])).toBe(true)
    expect(check("all", ["subject", "contains", "hello"], ["body", "excludes", "x, question"])).toBe(false)
    expect(check("any", ["subject", "contains", "bye"], ["mailbox", "isNot", "m2"])).toBe(true)
    expect(check("any", ["subject", "contains", "bye"], ["tag", "is", "bug"])).toBe(false)
    expect(check("any")).toBe(true)
  })

  it("know the office hours in summer, winter and the weekend", () => {
    const at = (time: string) => inOfficeHours(new Date(time))
    expect([at("2026-12-23T08:00:00Z"), at("2026-12-23T07:59:00Z"), at("2026-12-23T16:00:00Z"), at("2026-07-01T07:00:00Z"), at("2026-07-01T15:00:00Z"), at("2026-12-26T12:00:00Z")]).toEqual([true, false, false, true, false, false])
  })
})
