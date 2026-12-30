// Imports from made-up Intercom, Front and Zendesk accounts (test/fake.ts).
import { beforeAll, beforeEach, describe, expect, it } from "vitest"
import { call, owner, rows } from "./harness.ts"
import { fake, type Request } from "./fake.ts"
import { act } from "./mails.ts"

let cookie: string
let mailboxId: string
beforeAll(async () => {
  cookie = (await owner()).cookie
  await call("/mailboxes?create", { method: "POST", json: { address: "support@example.com", name: "Support" }, cookie })
  mailboxId = (await rows("SELECT id FROM mailboxes"))[0].id
})
beforeEach(() => {
  fake.requests.length = 0
})

const run = async (source: string) => {
  expect((await call("/import?start", { method: "POST", json: { source, mailboxId }, cookie })).status).toBe(303)
  for (let i = 0; i < 100; i++) {
    const [row] = await rows("SELECT * FROM imports WHERE source = ? ORDER BY created_at DESC LIMIT 1", source)
    if (row.status !== "running") return row
    await new Promise((resolve) => setTimeout(resolve, 100))
  }
  throw new Error("The import didn't finish")
}
const thread = (externalId: string) => rows("SELECT m.direction, m.text, m.author_name, m.from_email FROM messages m JOIN conversations c ON c.id = m.conversation_id WHERE c.external_id = ? ORDER BY m.created_at", externalId)
const json = (body: unknown) => ({ status: 200, body })
const onlyReads = () => {
  expect(fake.requests.every((r) => r.method === "GET")).toBe(true)
  expect(fake.sent()).toEqual([])
}

describe("Zendesk", () => {
  let updated = "2026-01-02T00:00:00Z"
  let limited = true
  const comments = [
    { id: 11, author_id: 1, public: true, html_body: "<p>My key</p>", plain_body: "My key", created_at: "2026-01-01T10:00:00Z", attachments: [{ content_url: "", file_name: "key.txt", content_type: "text/plain" }, { content_url: "", file_name: "gone.txt", content_type: "text/plain" }] },
    { id: 12, author_id: 2, public: false, plain_body: "Check the safe", created_at: "2026-01-01T11:00:00Z" },
    { id: 13, author_id: 2, public: true, plain_body: "Found it", created_at: "2026-01-01T12:00:00Z" },
  ]
  const users = [{ id: 1, name: "Ada", email: "Ada@Customer.example", role: "end-user" }, { id: 2, name: "Sam", email: "sam@example.com", role: "agent" }, { id: 3, name: "Phone", email: null, role: "end-user" }]
  const answer = (r: Request) => {
    if (r.auth !== `Basic ${Buffer.from("admin@example.com/token:zendesk-token").toString("base64")}`) return { status: 401 }
    if (r.path.startsWith("/api/v2/incremental/tickets/cursor"))
      return r.path.includes("cursor=two")
        ? json({ tickets: [{ id: 102, subject: "By phone", status: "open", requester_id: 3, updated_at: updated }], after_cursor: "three", end_of_stream: true })
        : json({ tickets: [{ id: 101, subject: "Lost key", status: "solved", requester_id: 1, updated_at: updated }, { id: 100, status: "deleted", requester_id: 1, updated_at: updated }], after_cursor: "two", end_of_stream: false })
    if (r.path.startsWith("/api/v2/tickets/101/comments")) {
      if (limited) {
        limited = false
        return { status: 429, headers: { "retry-after": "1" } }
      }
      return json({ comments, users })
    }
    if (r.path.startsWith("/api/v2/tickets/102/comments")) return json({ comments: [{ id: 21, author_id: 3, public: true, plain_body: "Hi", created_at: updated }], users })
    if (r.path === "/files/key") return json("contents")
    return undefined
  }

  it("brings tickets, notes and files, waits when asked to, and adds only what is new the next time", async () => {
    comments[0]!.attachments![0]!.content_url = `${fake.url}/files/key`
    comments[0]!.attachments![1]!.content_url = `${fake.url}/files/gone`
    fake.answer = answer
    expect(await run("zendesk")).toMatchObject({ status: "done", imported: 1, unchanged: 0, skipped: 1, missing_files: 1, error: null })
    onlyReads()
    expect(await thread("zendesk:101")).toEqual([
      { direction: "in", text: "My key", author_name: null, from_email: "ada@customer.example" },
      { direction: "note", text: "Check the safe", author_name: "Sam", from_email: null },
      { direction: "out", text: "Found it", author_name: "Sam", from_email: null },
    ])
    expect((await rows("SELECT status, subject FROM conversations WHERE external_id = 'zendesk:101'"))[0]).toEqual({ status: "closed", subject: "Lost key" })

    fake.requests.length = 0
    expect(await run("zendesk")).toMatchObject({ imported: 0, unchanged: 1 })
    expect(fake.requests.some((r) => r.path.includes("/101/"))).toBe(false)

    updated = "2026-01-03T00:00:00Z"
    comments.push({ id: 14, author_id: 1, public: true, plain_body: "Thanks", created_at: "2026-01-03T00:00:00Z" })
    expect(await run("zendesk")).toMatchObject({ imported: 1 })
    expect((await thread("zendesk:101")).map((m) => m.text)).toEqual(["My key", "Check the safe", "Found it", "Thanks"])

    // Merged here: what is new there goes along, and it doesn't come back.
    const [there] = await rows("SELECT id, contact_id, mailbox_id FROM conversations WHERE external_id = 'zendesk:101'")
    await rows(`INSERT INTO conversations (id, contact_id, mailbox_id, subject, last_message_at, created_at) VALUES ('into', '${there.contact_id}', '${there.mailbox_id}', 'Into', 1, 1)`)
    await act("/inbox/into?merge", { from: there.id }, cookie)
    updated = "2026-01-04T00:00:00Z"
    comments.push({ id: 15, author_id: 1, public: true, plain_body: "One more", created_at: "2026-01-04T00:00:00Z" })
    expect(await run("zendesk")).toMatchObject({ imported: 1 })
    expect(await run("zendesk")).toMatchObject({ imported: 0, unchanged: 1 })
    expect((await rows("SELECT text FROM messages WHERE conversation_id = 'into' AND external_id = 'zendesk:15'"))).toHaveLength(1)
    expect(await rows("SELECT id FROM conversations WHERE external_id = 'zendesk:101'")).toEqual([])

    // Removed because the customer asked: an import doesn't bring it back, only what they write from then on.
    expect((await call("/api/erase", { method: "POST", json: { email: "ada@customer.example" }, cookie })).status).toBe(200)
    expect(await run("zendesk")).toMatchObject({ imported: 0, unchanged: 0, skipped: 2 })
    expect(await rows("SELECT id FROM contacts WHERE email = 'ada@customer.example'")).toEqual([])
    updated = new Date(Date.now() + 60_000).toISOString()
    comments.push({ id: 16, author_id: 1, public: true, plain_body: "Me again", created_at: updated })
    expect(await run("zendesk")).toMatchObject({ imported: 1 })
    expect((await thread("zendesk:101")).map((m) => m.text)).toEqual(["Me again"])
  })
})

describe("Front", () => {
  it("brings messages and comments, not drafts, and sends its token nowhere else", async () => {
    fake.answer = (r) => {
      if (r.auth !== "Bearer front-token") return { status: 401 }
      if (r.path === "/conversations?limit=20") return json({ _results: [{ id: "cnv_1", subject: "Invoice", status: "archived", recipient: { handle: "eve@customer.example", name: "Eve" }, created_at: 1767261600, updated_at: 1767261700 }], _pagination: { next: `${fake.url}/conversations?limit=20&page_token=2` } })
      if (r.path.includes("page_token=2")) return json({ _results: [{ id: "cnv_2", status: "deleted", created_at: 1 }], _pagination: { next: null } })
      if (r.path.startsWith("/conversations/cnv_1/messages"))
        return json({
          _results: [
            { id: "msg_3", is_inbound: false, draft_mode: "shared", created_at: 1767261650, body: "draft" },
            { id: "msg_2", is_inbound: false, draft_mode: null, created_at: 1767261620, body: "<p>Paid</p>", author: { first_name: "Sam", last_name: "Lee" }, recipients: [{ role: "to", handle: "eve@customer.example" }] },
            { id: "msg_1", is_inbound: true, created_at: 1767261600, body: "<p>Is it paid?</p>", recipients: [{ role: "from", handle: "eve@customer.example", name: "Eve" }] },
          ],
          _pagination: { next: null },
        })
      if (r.path === "/conversations/cnv_1/comments") return json({ _results: [{ id: "com_1", body: "See the bank", posted_at: 1767261610, author: { first_name: "Kim" } }] })
      return undefined
    }
    expect(await run("front")).toMatchObject({ status: "done", imported: 1, skipped: 0 })
    onlyReads()
    expect(await thread("front:cnv_1")).toEqual([
      { direction: "in", text: "Is it paid?", author_name: null, from_email: "eve@customer.example" },
      { direction: "note", text: "See the bank", author_name: "Kim", from_email: null },
      { direction: "out", text: "Paid", author_name: "Sam Lee", from_email: null },
    ])

    fake.answer = () => json({ _results: [], _pagination: { next: "https://elsewhere.example/conversations" } })
    await call("/import?start", { method: "POST", json: { source: "front", mailboxId }, cookie })
    await new Promise((resolve) => setTimeout(resolve, 1500))
    const [row] = await rows("SELECT * FROM imports WHERE source = 'front' ORDER BY created_at DESC LIMIT 1")
    expect(row).toMatchObject({ status: "running", imported: 0 }) // refused, and waiting for its next try
    await call("/import?stop", { method: "POST", json: { id: row.id }, cookie })
  })
})

describe("Intercom", () => {
  it("brings the first message, answers and notes", async () => {
    const conversation = { id: "77", title: "", state: "open", created_at: 1767261600, updated_at: 1767261900, source: { id: "s", subject: "<p>Wifi</p>", body: "<p>No wifi</p>", author: { type: "user", name: "Bo", email: "bo@customer.example" }, attachments: [] }, contacts: { contacts: [{ id: "c1" }] } }
    fake.answer = (r) => {
      if (r.auth !== "Bearer intercom-token") return { status: 401 }
      if (r.path === "/conversations?per_page=20") return json({ conversations: [conversation], pages: { next: null } })
      if (r.path.startsWith("/conversations/77"))
        return json({
          ...conversation,
          conversation_parts: {
            conversation_parts: [
              { id: "1", part_type: "assignment", body: null, created_at: 1767261610, author: { type: "admin", name: "Sam" } },
              { id: "2", part_type: "note", body: "<p>Router 3</p>", created_at: 1767261620, author: { type: "admin", name: "Sam" } },
              { id: "3", part_type: "comment", body: "<p>Try again</p>", created_at: 1767261630, author: { type: "admin", name: "Sam" } },
            ],
          },
        })
      return undefined
    }
    expect(await run("intercom")).toMatchObject({ status: "done", imported: 1 })
    onlyReads()
    expect((await thread("intercom:77")).map((m) => [m.direction, m.text])).toEqual([["in", "No wifi"], ["note", "Router 3"], ["out", "Try again"]])
    expect((await rows("SELECT subject FROM conversations WHERE external_id = 'intercom:77'"))[0].subject).toBe("Wifi")
  })
})
