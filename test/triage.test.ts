// Spam, blocked senders, merging and changing many, on the built Worker.
import { beforeAll, beforeEach, describe, expect, it } from "vitest"
import { fake } from "./fake.ts"
import { addUser, call, owner, rows, visible } from "./harness.ts"
import { act, deliver, last, mail } from "./mails.ts"

let cookie: string
let sam: { id: string; cookie: string }
beforeAll(async () => {
  cookie = (await owner()).cookie
  sam = await addUser("sam@example.com", "member")
  await act("/mailboxes?create", { address: "support@example.com", inboundAddress: "support@in.example.com", name: "Support", signature: "" }, cookie)
  await act("/mailboxes?create", { address: "billing@example.com", inboundAddress: "", name: "Billing", signature: "" }, cookie)
})
beforeEach(() => void (fake.requests.length = 0))

const received = async (o: Parameters<typeof mail>[0] = {}, how?: Parameters<typeof deliver>[1]) => {
  expect(await deliver(mail(o), how)).toEqual(["stored"])
  return (await last()).conversation_id as string
}
const conversation = async (id: string) => (await rows(`SELECT * FROM conversations WHERE id = '${id}'`))[0]
const view = async (name: string) => visible((await call(`/inbox?view=${name}`, { cookie })).text)
const bulk = (ids: string[], change: object, as = cookie) => call("/api/conversations", { method: "POST", json: { ids, change }, cookie: as })

describe("spam", () => {
  it("leaves every view but its own, and a new mail doesn't bring it back", async () => {
    const id = await received({ subject: "Cheap watches", id: "<w1@spam.example>", from: "eve@spam.example" })
    await act(`/inbox/${id}?status`, { status: "spam" }, cookie)
    for (const name of ["open", "all", "unassigned"]) expect(await view(name)).not.toContain("Cheap watches")
    expect(await view("spam")).toContain("Cheap watches")
    expect(await received({ subject: "Re: Cheap watches", from: "eve@spam.example", headers: ["In-Reply-To: <w1@spam.example>"] })).toBe(id)
    expect((await conversation(id)).status).toBe("spam")
    await act(`/inbox/${id}?status`, { status: "open" }, cookie)
    expect(await view("open")).toContain("Cheap watches")
  })

  it("is where a blocked sender's mail goes, without rules or a notification, until someone allows it", async () => {
    const from = "Mal <mal@spam.example>"
    const first = await received({ subject: "Offer one", from })
    await act(`/inbox/${first}?assign`, { assigneeId: sam.id }, cookie)
    await rows("DELETE FROM notifications")
    await act("/rules?create", { name: "Tag offers", trigger: "new", match: "all", last: false, conditions: [{ field: "subject", op: "contains", value: "offer" }], actions: [{ type: "tag", value: "Offer" }] }, cookie)
    await act(`/inbox/${first}?block`, { blocked: true }, cookie)
    expect((await conversation(first)).status).toBe("spam")

    const second = await received({ subject: "Offer two", from })
    expect((await conversation(second)).status).toBe("spam")
    await received({ subject: "Re: Offer one", from })
    expect(await rows("SELECT * FROM conversation_tags")).toEqual([])
    expect(await rows("SELECT * FROM notifications")).toEqual([])

    await act(`/inbox/${second}?status`, { status: "open" }, cookie)
    const third = await received({ subject: "Offer three", from })
    expect((await conversation(third)).status).toBe("open")
    expect(await rows("SELECT tag FROM conversation_tags")).toEqual([{ tag: "Offer" }])
  })

  it("never takes another customer's conversation along", async () => {
    const id = await received({ subject: "Shared", id: "<s1@customer.example>", from: "ada@customer.example", headers: ["Cc: mal2@spam.example"] })
    await act(`/inbox/${await received({ subject: "Junk", from: "mal2@spam.example" })}?block`, { blocked: true }, cookie)
    expect(await received({ subject: "Re: Shared", from: "mal2@spam.example", headers: ["In-Reply-To: <s1@customer.example>"] })).toBe(id)
    expect((await conversation(id)).status).toBe("open")
  })

  it("ends for someone we write to", async () => {
    const id = await received({ subject: "Wrongly blocked", from: "kim@customer.example" })
    await act(`/inbox/${id}?block`, { blocked: true }, cookie)
    await act(`/inbox/${id}?reply`, { text: "Sorry" }, cookie)
    expect((await conversation(id)).status).toBe("open")
    expect((await rows("SELECT spam FROM contacts WHERE email = 'kim@customer.example'"))[0]).toEqual({ spam: 0 })
  })
})

describe("merging", () => {
  const from = "Bo <bo@customer.example>"
  it("moves everything, and old links and answers find it", async () => {
    const one = await received({ subject: "First", from, text: "one" })
    const two = await received({ subject: "Second", from, text: "two" })
    await act(`/inbox/${two}?reply`, { text: "answer to two" }, cookie)
    await act(`/inbox/${two}?tag`, { tag: "Urgent" }, cookie)
    await act(`/inbox/${two}?assign`, { assigneeId: sam.id }, cookie)
    await act(`/inbox/${one}?status`, { status: "closed" }, cookie)
    const { replyTo } = fake.sent()[0]

    await act(`/inbox/${one}?merge`, { from: two }, cookie)
    expect(await conversation(two)).toBeUndefined()
    expect(await conversation(one)).toMatchObject({ subject: "First", status: "open", assignee_id: sam.id })
    const thread = await rows(`SELECT direction, text FROM messages WHERE conversation_id = '${one}' ORDER BY created_at, rowid`)
    expect(thread.map((m) => m.text)).toEqual(["one", "two", "answer to two", "Merged with the conversation “Second”."])
    expect(visible((await call(`/inbox/${one}`, { cookie })).text)).toContain("Urgent")
    const old = await call(`/inbox/${two}`, { cookie })
    expect([old.status, old.headers.get("location")]).toEqual([303, `/inbox/${one}`])
    const to = typeof replyTo === "string" ? replyTo : replyTo.email
    expect(await received({ subject: "Something else", from }, { to })).toBe(one)

    // And once more: the first link still works.
    const three = await received({ subject: "Third", from })
    await act(`/inbox/${three}?merge`, { from: one }, cookie)
    expect((await call(`/inbox/${two}`, { cookie })).headers.get("location")).toBe(`/inbox/${three}`)
  })

  it("is refused for another customer or mailbox, a chat, spam and itself", async () => {
    const id = await received({ subject: "Mine", from })
    const refused = async (other: string) => {
      expect((await act(`/inbox/${id}?merge`, { from: other }, cookie)).status).toBeGreaterThanOrEqual(400)
      expect(await conversation(other)).toBeDefined()
    }
    await refused(id)
    await refused(await received({ subject: "Theirs", from: "other@customer.example" }))
    await refused(await received({ subject: "Elsewhere", from }, { to: "billing@example.com" }))
    const chat = await received({ subject: "Chat", from })
    await rows(`UPDATE conversations SET website = 'https://www.example.com' WHERE id = '${chat}'`)
    await refused(chat)
    const spam = await received({ subject: "Junk", from })
    await act(`/inbox/${spam}?status`, { status: "spam" }, cookie)
    await refused(spam)
  })
})

describe("many at once", () => {
  it("are closed, given, tagged and marked together", async () => {
    const ids = [await received({ subject: "Many 1" }), await received({ subject: "Many 2" })]
    const both = async () => Promise.all(ids.map(conversation))
    await rows("DELETE FROM notifications")
    await act(`/inbox/${ids[0]}?assign`, { assigneeId: sam.id }, cookie)
    expect((await bulk([...ids, "gone"], { type: "assign", assigneeId: sam.id })).status).toBe(200)
    expect((await both()).map((c) => c.assignee_id)).toEqual([sam.id, sam.id])
    expect(await rows("SELECT kind FROM notifications")).toHaveLength(2)
    await bulk([...ids, "gone"], { type: "tag", tag: "Batch" })
    await bulk(ids, { type: "tag", tag: "batch" })
    expect(await rows("SELECT tag FROM conversation_tags WHERE tag LIKE 'batch'")).toEqual([{ tag: "Batch" }, { tag: "Batch" }])
    await bulk(ids, { type: "unread", unread: false })
    await bulk(ids, { type: "status", status: "closed" })
    expect((await both()).map((c) => [c.status, c.unread])).toEqual([["closed", 0], ["closed", 0]])
    expect((await bulk(ids, { type: "assign", assigneeId: "nobody" })).status).toBe(400)
    expect((await bulk(Array(51).fill("x"), { type: "unread", unread: true })).status).toBe(400)
  })

  it("are not for a viewer or a stranger", async () => {
    const id = await received({ subject: "Hands off" })
    const viewer = await addUser("watcher@example.com", "viewer")
    expect((await bulk([id], { type: "status", status: "spam" }, viewer.cookie)).status).toBe(403)
    expect((await call("/api/conversations", { method: "POST", json: { ids: [id], change: { type: "status", status: "spam" } } })).status).toBe(401)
    for (const [name, json] of [["block", { blocked: true }], ["merge", { from: "x" }]] as const) expect((await act(`/inbox/${id}?${name}`, json, viewer.cookie)).status).toBe(403)
    expect((await conversation(id)).status).toBe("open")
    expect((await call("/inbox", { cookie: viewer.cookie })).text).not.toMatch(/<input[^>]*Hands off/)
  })
})
