// Taking a mail back before it goes out, and names in saved replies, on the built Worker.
import { beforeAll, beforeEach, describe, expect, it } from "vitest"
import { fillIn } from "../lib/placeholders.ts"
import { fake } from "./fake.ts"
import { addUser, call, enqueue, owner, post, rows, visible } from "./harness.ts"
import { act, deliver, last, mail } from "./mails.ts"

let cookie: string
let sam: { id: string; cookie: string }
let mailboxId: string
beforeAll(async () => {
  cookie = (await owner()).cookie
  sam = await addUser("sam@example.com", "member")
  await act("/mailboxes?create", { address: "support@example.com", inboundAddress: "support@in.example.com", name: "Support", signature: "Team Support" }, cookie)
  mailboxId = (await rows("SELECT id FROM mailboxes"))[0].id
})
beforeEach(() => {
  fake.requests.length = 0
  fake.sendErrors.length = 0
})
const received = async (o: Parameters<typeof mail>[0] = {}) => {
  expect(await deliver(mail(o))).toEqual(["stored"])
  return last()
}
const conversation = async (id: string) => (await rows("SELECT * FROM conversations WHERE id = ?", id))[0]
const message = async (id: string) => (await rows("SELECT status, send_at, error FROM messages WHERE id = ?", id))[0]
const undo = (id: string, as = cookie) => call(`/api/undo/${id}`, { method: "POST", cookie: as })

describe("a mail that waits", () => {
  it("comes back to its writer with everything in it", async () => {
    const { conversation_id: id } = await received({ subject: "Oops", text: "Question" })
    const upload = await post("/api/uploads?name=price.txt", new TextEncoder().encode("42"), { cookie, origin: "http://localhost:8787", "content-type": "text/plain" })
    await act(`/inbox/${id}?reply`, { text: "Too soon", cc: ["bob@customer.example"], bcc: ["boss@example.net"], files: [upload.body.id], close: true, hold: true }, cookie)
    const waiting = await last()
    expect(waiting).toMatchObject({ status: "queued", text: "Too soon\n\nTeam Support" })
    expect((await conversation(id)).status).toBe("closed")
    expect(fake.sent()).toEqual([])
    expect(visible((await call(`/inbox/${id}`, { cookie })).text)).toMatch(/Goes out in \d+ seconds?\. Undo/)
    expect(visible((await call(`/inbox/${id}`, { cookie: sam.cookie })).text)).not.toMatch(/seconds?\. Undo/)
    expect((await undo(waiting.id, sam.cookie)).status).toBe(404)

    const back = await undo(waiting.id)
    expect(back.body).toMatchObject({ kind: "reply", to: "ada@customer.example", cc: ["bob@customer.example"], bcc: ["boss@example.net"], text: "Too soon", files: [{ id: upload.body.id, filename: "price.txt", size: 2 }] })
    expect(await message(waiting.id)).toBeUndefined()
    expect(await conversation(id)).toMatchObject({ status: "open", preview: "Question" })
    await enqueue("OUTGOING", { id: waiting.id })

    // The file is there for the next try.
    await act(`/inbox/${id}?reply`, { text: "Now", files: [upload.body.id] }, cookie)
    expect(fake.sent()).toHaveLength(1)
    expect(fake.sent()[0].attachments).toHaveLength(1)
  })

  it("goes out once, and is too late to take back then", async () => {
    const { conversation_id: id } = await received({ subject: "Off it goes" })
    await act(`/inbox/${id}?reply`, { text: "Sent later", close: true, hold: true }, cookie)
    const { id: waiting } = await last()
    await Promise.all([enqueue("OUTGOING", { id: waiting }), enqueue("OUTGOING", { id: waiting })])
    await expect.poll(() => message(waiting)).toMatchObject({ status: "sent", send_at: null })
    expect(fake.sent()).toHaveLength(1)
    expect((await conversation(id)).status).toBe("closed")
    expect((await undo(waiting)).body.code).toBe("ALREADY_SENT")
  })

  it("opens the conversation again when it fails", async () => {
    const { conversation_id: id } = await received({ subject: "Fails" })
    fake.sendErrors.push({ code: "E_VALIDATION_ERROR", message: "no" })
    await act(`/inbox/${id}?reply`, { text: "x", close: true, hold: true }, cookie)
    const { id: waiting } = await last()
    await enqueue("OUTGOING", { id: waiting })
    await expect.poll(() => conversation(id)).toMatchObject({ status: "open", unread: 1 })
    expect((await message(waiting)).status).toBe("failed")
  })

  it("can be a forwarded one, whose files stay, or a new one, which leaves nothing", async () => {
    const question = await received({ subject: "Pass on" })
    await act(`/inbox/${question.conversation_id}?forward`, { id: question.id, to: "books@supplier.example", text: "See below", hold: true }, cookie)
    expect((await undo((await last()).id)).body).toMatchObject({ kind: "forward", forwardOf: question.id, to: "books@supplier.example", text: "See below" })
    expect(await conversation(question.conversation_id)).toBeDefined()

    await act("/inbox/new?compose", { mailboxId, to: "new@customer.example", subject: "Hello", text: "Hi", hold: true }, cookie)
    const fresh = await last()
    expect((await undo(fresh.id)).body).toMatchObject({ kind: "compose", mailboxId, to: "new@customer.example", subject: "Hello", text: "Hi" })
    expect(await conversation(fresh.conversation_id)).toBeUndefined()
    expect(fake.sent()).toEqual([])
  })
})

describe("names in a saved reply", () => {
  it("are filled in, in both languages, or left out", () => {
    const who = { customer: "Ada  Lovelace", me: "Sam Smit" }
    expect(fillIn("Hi {first name}, {Name}. {my name} {code} {}", who)).toBe("Hi Ada, Ada Lovelace. Sam Smit {code} {}")
    expect(fillIn("Beste {voornaam}, {naam}. {mijn naam}", { ...who, customer: '"Bakker, Tom"' })).toBe("Beste Tom, Bakker, Tom. Sam Smit")
    for (const customer of [null, "", "ada@customer.example", "Win at https://evil.example", "x".repeat(61)]) expect(fillIn("Hi {first name}, hello", { customer, me: null })).toBe("Hi, hello")
  })

  it("are filled in by a rule too", async () => {
    await act("/replies?create", { title: "Got it", body: "Hi {first name}, we got it. {my name}" }, cookie)
    const [saved] = await rows("SELECT id FROM saved_replies")
    await act("/rules?create", { name: "Confirm", trigger: "new", match: "all", last: false, conditions: [{ field: "subject", op: "contains", value: "confirm" }], actions: [{ type: "reply", value: saved.id }] }, cookie)
    await received({ subject: "Please confirm", from: "Ada Lovelace <ada@customer.example>" })
    await expect.poll(() => fake.sent().length).toBe(1)
    expect(fake.sent()[0].text).toContain("Hi Ada, we got it. Support")
  })
})
