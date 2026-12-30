// Removing a customer's data, on the built Worker and on its own database and files.
import { beforeAll, beforeEach, describe, expect, it } from "vitest"
import { fake } from "./fake.ts"
import { addUser, call, owner, post, rows, visible } from "./harness.ts"
import { act, crlf, deliver, last, mail } from "./mails.ts"

let cookie: string
beforeAll(async () => {
  cookie = (await owner()).cookie
  await act("/mailboxes?create", { address: "support@example.com", inboundAddress: "support@in.example.com", name: "Support" }, cookie)
})
beforeEach(() => {
  fake.requests.length = 0
})
const ada = "ada@customer.example"
const find = (email: string, as = cookie) => call("/api/erase/find", { method: "POST", json: { email }, cookie: as })
const erase = (email: string, as = cookie) => call("/api/erase", { method: "POST", json: { email }, cookie: as })
const from = async (who: string, o: Parameters<typeof mail>[0] = {}) => {
  expect(await deliver(mail({ from: who, ...o }), { from: who })).toEqual(["stored"])
  return last()
}
const everything = async () => {
  const tables = (await rows("SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT LIKE '\\_%' ESCAPE '\\' AND name NOT LIKE 'sqlite%' AND name NOT LIKE 'd1%'")).map((r) => r.name as string)
  return JSON.stringify(await Promise.all(tables.map((t) => rows(`SELECT * FROM "${t}"`)))).toLowerCase()
}

describe("removing a customer's data", () => {
  it("is for owners and admins", async () => {
    await from(ada)
    for (const role of ["member", "viewer"] as const) {
      const user = await addUser(`${role}@example.com`, role)
      expect((await find(ada, user.cookie)).status).toBe(403)
      expect((await erase(ada, user.cookie)).status).toBe(403)
      expect(visible((await call("/settings", { cookie: user.cookie })).text)).not.toContain("Remove data")
    }
    expect((await find(ada, "")).status).toBe(401)
    expect(await rows("SELECT id FROM contacts WHERE email = ?", ada)).toHaveLength(1)
  })

  it("refuses our own addresses, and says when there is nothing", async () => {
    for (const ours of ["support@example.com", "Support@in.example.com", "owner@example.com"]) expect((await erase(ours)).body.code).toBe("NOT_A_CUSTOMER")
    expect((await find("nobody@customer.example")).body).toMatchObject({ found: false, messages: 0 })
    expect((await erase("nobody@customer.example")).status).toBe(404)
  })

  it("takes everything of theirs and leaves the rest", async () => {
    // Their own conversation, with a file, a note naming a colleague, a tag, an answer, and one that is merged into it.
    const boundary = "b1"
    await deliver(crlf(`From: Ada Lovelace <${ada}>`, "To: support@example.com", "Subject: My passport", "Message-ID: <passport@customer.example>", `Content-Type: multipart/mixed; boundary=${boundary}`, "", `--${boundary}`, "Content-Type: text/plain", "", "See the file.", `--${boundary}`, 'Content-Type: text/plain; name="passport.txt"', 'Content-Disposition: attachment; filename="passport.txt"', "", "Secret", `--${boundary}--`))
    const own = await last()
    const [file] = await rows("SELECT id FROM attachments WHERE message_id = ?", own.id)
    expect((await call(`/api/attachments/${file.id}`, { cookie })).status).toBe(200)
    const second = await from(ada, { subject: "Second question" })
    await act(`/inbox/${own.conversation_id}?merge`, { from: second.conversation_id }, cookie)
    await act(`/inbox/${own.conversation_id}?note`, { text: "@Member have a look" }, cookie)
    await act(`/inbox/${own.conversation_id}?tag`, { tag: "Passport" }, cookie)
    await act(`/inbox/${own.conversation_id}?forward`, { id: own.id, to: "police@example.net", text: "Is this real?" }, cookie)

    // Bob's conversation: Ada is in copy, wrote in it herself, and Bob names her address.
    const bob = "bob@other.example"
    const question = await from(bob, { subject: "Shared booking", text: `Ask ${ada} too` })
    await act(`/inbox/${question.conversation_id}?reply`, { text: "Fine by us", cc: [ada, "carl@other.example"] }, cookie)
    const answer = await last()
    expect(await deliver(mail({ from: ada, subject: "Re: Shared booking", text: "Ada says no", headers: [`In-Reply-To: ${answer.message_id}`] }), { to: `support+t_${answer.thread_token}@in.example.com` })).toEqual(["stored"])
    expect((await last()).conversation_id).toBe(question.conversation_id)

    const found = (await find(` ${ada.toUpperCase()} `)).body
    expect(found).toMatchObject({ found: true, files: 1, others: 1, named: 1 })
    expect(found.conversations).toBeGreaterThanOrEqual(1)
    expect(await rows("SELECT id FROM messages WHERE id = ?", own.id)).toHaveLength(1)

    expect((await erase(ada)).status).toBe(200)
    expect((await call(`/api/attachments/${file.id}`, { cookie })).status).toBe(404)
    expect((await call(`/inbox/${own.conversation_id}`, { cookie })).status).toBe(404)
    const left = await everything()
    for (const gone of ["lovelace", "ada says no", "passport", "is this real", "second question"]) expect(left).not.toContain(gone)
    // Only where Bob wrote it himself.
    expect(left.split(ada)).toHaveLength(2)

    const [conversation] = await rows("SELECT preview FROM conversations WHERE id = ?", question.conversation_id)
    expect(conversation.preview).toBe("Fine by us")
    expect((await rows("SELECT cc FROM messages WHERE id = ?", answer.id))[0].cc).toBe('["carl@other.example"]')
    expect((await rows("SELECT conversations, messages FROM erasures"))).toEqual([{ conversations: found.conversations, messages: found.messages }])
    expect(visible((await call("/settings", { cookie })).text)).toMatch(/removed \d+ messages/)
    expect((await find(ada)).body).toMatchObject({ found: false, named: 1 })

    // They can write again, as someone new.
    await from(ada, { subject: "Hello again" })
    expect(await rows("SELECT id FROM contacts WHERE email = ?", ada)).toHaveLength(1)
  })

  it("keeps a file that another customer's mail has too", async () => {
    const bob = await from("bob@other.example", { subject: "Plan" })
    const upload = await post("/api/uploads?name=plan.txt", new TextEncoder().encode("42"), { cookie, origin: "http://localhost:8787", "content-type": "text/plain" })
    await act(`/inbox/${bob.conversation_id}?reply`, { text: "The plan", files: [upload.body.id] }, cookie)
    const sent = await last()
    await act(`/inbox/${bob.conversation_id}?forward`, { id: sent.id, to: "eve@customer.example", text: "For you" }, cookie)
    expect((await erase("eve@customer.example")).status).toBe(200)
    const [file] = await rows("SELECT id FROM attachments WHERE message_id = ?", sent.id)
    expect((await call(`/api/attachments/${file.id}`, { cookie })).status).toBe(200)
  })
})
