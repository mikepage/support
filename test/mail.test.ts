// Mail in and out on the built Worker, through its email handler and queue,
// and a stand-in for Cloudflare's sending (test/fake.ts).
import { readdirSync, readFileSync } from "node:fs"
import { i18n } from "../src/messages.ts"
import { beforeAll, beforeEach, describe, expect, it } from "vitest"
import { addUser, call, enqueue, owner, post, rows, visible } from "./harness.ts"
import { act, crlf, deliver, last, mail } from "./mails.ts"
import { fake } from "./fake.ts"

/** One of Cloudflare's events about a mail we sent. */
const event = (kind: string, messageId: string, recipient: string, more: object = {}) => enqueue("MAIL_EVENTS", { type: `cf.email.sending.message.${kind}`, payload: { messageId, recipient, ...more } })
const status = async (id: string) => (await rows("SELECT status, error FROM messages WHERE id = ?", id))[0]
const conversation = async (id: string) => (await rows("SELECT * FROM conversations WHERE id = ?", id))[0]

let cookie: string
beforeAll(async () => {
  cookie = (await owner()).cookie
  const made = await act("/mailboxes?create", { address: "Support@example.com", inboundAddress: "support@in.example.com", name: "Support", signature: "Team Support" }, cookie)
  expect(made.status).toBe(303)
  expect((await act("/mailboxes?create", { address: "billing@example.com", inboundAddress: "", name: "Billing" }, cookie)).status).toBe(303)
})
beforeEach(() => {
  fake.requests.length = 0
  fake.sendErrors.length = 0
})

describe("received mail", () => {
  it("becomes an open, unread conversation, once per Message-ID and mailbox", async () => {
    const raw = mail({ id: "<once@customer.example>" })
    expect(await deliver(raw)).toEqual(["stored"])
    const row = await last()
    expect(row).toMatchObject({ direction: "in", from_email: "ada@customer.example", from_name: "Ada", text: "It is cold.", authentic: 1 })
    expect(await conversation(row.conversation_id)).toMatchObject({ subject: "Broken heating", preview: "It is cold.", status: "open", unread: 1 })
    expect(await deliver(raw)).toEqual(["not stored"])
    expect(await deliver(raw, { to: ["support@in.example.com", "billing@example.com", "nobody@in.example.com"] })).toEqual(["not stored", "stored", "No such address here"])
  })

  it("keeps the bytes of other encodings", async () => {
    const raw = Buffer.concat([Buffer.from(crlf("From: a@b.example", "Subject: Latin", "Message-ID: <latin@b.example>", "Content-Type: text/plain; charset=iso-8859-1", "Content-Transfer-Encoding: 8bit", "", "")), Buffer.from("Caf\u00e9 gesloten", "latin1")])
    await deliver(raw)
    expect((await last()).text).toBe("Café gesloten")
  })

  it("is answered at Reply-To, and flagged when the sender can't be confirmed", async () => {
    await deliver(mail({ from: "Website <form@ourselves.example>", subject: "Form", headers: ["Reply-To: Bob <Bob@visitor.example>"] }), { from: "form@ourselves.example", spf: "fail", dkim: "pass header.d=other.example" })
    const row = await last()
    expect(row).toMatchObject({ from_email: "form@ourselves.example", reply_to: "bob@visitor.example", authentic: 0 })
    const page = visible((await call(`/inbox/${row.conversation_id}`, { cookie })).text)
    expect(page).toContain("Answers go to bob@visitor.example")
    expect(page).toContain("could not be confirmed")
  })

  it("trusts only Cloudflare's own verdict, for the domain in From", async () => {
    const verdict = async (o: Parameters<typeof deliver>[1], headers: string[] = []) => {
      await deliver(mail({ headers }), { from: "x@mailer.example", spf: "pass", ...o })
      return (await last()).authentic
    }
    expect(await verdict({})).toBe(0)
    expect(await verdict({ dkim: "pass header.d=customer.example" })).toBe(1)
    expect(await verdict({ dkim: "fail header.d=customer.example" })).toBe(0)
    expect(await verdict({ dmarc: "pass header.from=customer.example" })).toBe(1)
    expect(await verdict({ dmarc: "fail header.from=customer.example" })).toBe(0)
    expect(await verdict({ dkim: "pass header.d=customer.example", dmarc: "fail header.from=customer.example" })).toBe(0)
    // Written in the mail itself, below Cloudflare's.
    expect(await verdict({}, ["Authentication-Results: mx.cloudflare.net; dkim=pass header.d=customer.example; dmarc=pass header.from=customer.example"])).toBe(0)
    // Smuggled in through the sender's address.
    expect(await verdict({ from: '"a; dmarc=pass header.from=customer.example; x"@evil.example' })).toBe(0)
    expect(await verdict({ from: "(a; dmarc=pass header.from=customer.example@evil.example" })).toBe(0)
  })

  it("stores attachments, and only shows types that can't run a script", async () => {
    const part = (type: string, name: string, content: string) => [`--b`, `Content-Type: ${type}`, `Content-Disposition: attachment; filename="${name}"`, "Content-Transfer-Encoding: base64", "", Buffer.from(content).toString("base64")]
    await deliver(crlf("From: ada@customer.example", "Subject: Files", "Message-ID: <files@c.example>", "MIME-Version: 1.0", 'Content-Type: multipart/mixed; boundary="b"', "", "--b", "Content-Type: text/plain", "", "See files", ...part("text/html", "x.html", "<script>alert(1)</script>"), ...part("text/plain", "a.txt", "hello"), "--b--", ""))
    const files = await rows("SELECT * FROM attachments WHERE message_id = ?", (await last()).id)
    const [html, txt] = ["x.html", "a.txt"].map((name) => files.find((f) => f.filename === name))
    const shown = await call(`/api/attachments/${html.id}`, { cookie })
    expect(shown.headers.get("content-type")).toBe("application/octet-stream")
    expect(shown.headers.get("content-disposition")).toMatch(/^attachment/)
    const plain = await call(`/api/attachments/${txt.id}`, { cookie })
    expect([plain.text, plain.headers.get("content-disposition")]).toEqual(["hello", expect.stringMatching(/^inline/)])
    expect((await call(`/api/attachments/${txt.id}`)).status).toBe(401)
  })

  it("can't break out of the page it is shown in", async () => {
    await deliver(crlf("From: ada@customer.example", "Subject: </script><script>alert(1)</script>", "Message-ID: <xss@c.example>", "Content-Type: text/html", "", "<p>Hi</p></script><script>alert(2)</script>"))
    const page = (await call(`/inbox/${(await last()).conversation_id}`, { cookie })).text
    expect(page).not.toContain("<script>alert(")
  })
})

describe("an answer", () => {
  it("goes out from the mailbox, and its own answer finds the conversation by the address alone", async () => {
    await deliver(mail({ id: "<start@customer.example>", subject: "Lamp" }))
    const { conversation_id: id } = await last()
    expect((await act(`/inbox/${id}?reply`, { text: "We'll fix <it>." }, cookie)).status).toBe(303)

    const [sent] = fake.sent()
    expect(sent).toMatchObject({ from: { email: "support@example.com", name: "Support" }, subject: "Re: Lamp", to: "ada@customer.example", headers: { "In-Reply-To": "<start@customer.example>", References: "<start@customer.example>" } })
    expect(sent).toMatchObject({ text: "We'll fix <it>.\n\nTeam Support", html: expect.stringContaining("We'll fix &lt;it&gt;.<br>") })
    // Cloudflare refuses a mail with any header it doesn't know.
    expect(Object.keys(sent.headers).sort()).toEqual(["In-Reply-To", "References"])
    expect(sent.replyTo.email).toMatch(/^support\+t_[0-9a-f]{24}@in\.example\.com$/)
    expect(await last()).toMatchObject({ status: "sent", direction: "out", message_id: expect.stringMatching(/^<sent-/) })
    expect((await conversation(id)).assignee_id).toBe((await owner()).id)

    // Closed, then answered from another address with a new subject and no headers.
    await act(`/inbox/${id}?status`, { status: "closed" }, cookie)
    await deliver(mail({ from: "colleague@customer.example", subject: "Something else" }), { to: sent.replyTo.email.toUpperCase(), from: "colleague@customer.example" })
    expect((await last()).conversation_id).toBe(id)
    expect(await conversation(id)).toMatchObject({ status: "open", unread: 1 })

    // The next answer still goes to the contact unless someone picks the colleague; never to a stranger.
    fake.requests.length = 0
    await act(`/inbox/${id}?reply`, { text: "One" }, cookie)
    await act(`/inbox/${id}?reply`, { text: "Two", to: "colleague@customer.example" }, cookie)
    await act(`/inbox/${id}?reply`, { text: "Three", to: "stranger@example.net" }, cookie)
    expect(fake.sent().map((s) => s.to)).toEqual(["ada@customer.example", "colleague@customer.example"])
  })

  it("is found by headers and by subject, within its own mailbox only", async () => {
    await deliver(mail({ id: "<hdr@customer.example>", subject: "Header case" }))
    const { conversation_id: id } = await last()
    await deliver(mail({ subject: "whatever", headers: ["References: <hdr@customer.example>"] }))
    expect((await last()).conversation_id).toBe(id)
    await deliver(mail({ subject: "Antw: RE: header  case" }))
    expect((await last()).conversation_id).toBe(id)
    await deliver(mail({ subject: "Header case" }))
    expect((await last()).conversation_id).not.toBe(id)
    await deliver(mail({ subject: "Re: Header case", headers: ["In-Reply-To: <hdr@customer.example>"] }), { to: "billing@example.com" })
    expect((await last()).conversation_id).not.toBe(id)
  })

  it("that fails stays, and can be sent again once", async () => {
    await deliver(mail({ subject: "Fails" }))
    const { conversation_id: id } = await last()
    fake.sendErrors.push({ code: "E_SENDER_DOMAIN_NOT_AVAILABLE", message: "Domain not available for sending" })
    await act(`/inbox/${id}?reply`, { text: "Hello", close: true }, cookie)
    const failed = await last()
    expect(failed).toMatchObject({ status: "failed", error: expect.stringContaining("Domain not available") })
    expect((await conversation(id)).status).toBe("open")
    await act(`/inbox/${id}?retry`, { id: failed.id }, cookie)
    expect((await last()).status).toBe("sent")
    await act(`/inbox/${id}?retry`, { id: failed.id }, cookie)
    expect(fake.sent()).toHaveLength(2)
  })

  it("isn't sent again when Cloudflare gave no clear answer", async () => {
    await deliver(mail({ subject: "Unknown" }))
    const { conversation_id: id } = await last()
    fake.sendErrors.push({ message: "Network connection lost." })
    await act(`/inbox/${id}?reply`, { text: "Hello" }, cookie)
    const unknown = await last()
    expect(unknown.status).toBe("unknown")
    await act(`/inbox/${id}?retry`, { id: unknown.id }, cookie)
    expect(fake.sent()).toHaveLength(1)
  })
})

describe("bounces and complaints", () => {
  const blocked = async (email: string) => (await rows("SELECT blocked FROM contacts WHERE email = ?", email))[0].blocked
  const sentTo = async (address: string) => {
    await deliver(mail({ from: address, subject: `For ${address}` }), { from: address })
    const { conversation_id: id } = await last()
    await act(`/inbox/${id}?reply`, { text: "Hello", close: true }, cookie)
    expect((await conversation(id)).status).toBe("closed")
    const { id: message, message_id: messageId } = await last()
    return { id, message: message as string, messageId: messageId as string }
  }

  it("open the conversation and block the address until someone lifts it", async () => {
    const { id, message, messageId } = await sentTo("gone@customer.example")
    await event("delivered", messageId, "gone@customer.example")
    await event("bounced", messageId, "someone-else@customer.example", { bounce: { type: "hard" } })
    await event("bounced", messageId, "Gone@customer.example", { bounce: { type: "hard", reason: "550 unknown" } })
    await expect.poll(() => status(message), { timeout: 8000 }).toEqual({ status: "bounced", error: "550 unknown" })
    await expect.poll(() => conversation(id)).toMatchObject({ status: "open", unread: 1 })

    fake.requests.length = 0
    await expect.poll(() => blocked("gone@customer.example")).toBe("hard_bounce")
    await act(`/inbox/${id}?reply`, { text: "Again" }, cookie)
    expect(fake.sent()).toHaveLength(0)
    await act(`/inbox/${id}?unblock`, { email: "gone@customer.example" }, cookie)
    // Cloudflare's own list can still hold it back: the page says where to lift that.
    fake.sendErrors.push({ code: "E_RECIPIENT_SUPPRESSED", message: "x" })
    await act(`/inbox/${id}?reply`, { text: "Again" }, cookie)
    expect(await last()).toMatchObject({ status: "failed", error: expect.stringContaining("suppression list") })
  })

  it("block after three soft bounces, and at once on a complaint", async () => {
    for (const expected of [null, null, "soft_bounce"]) {
      const { message, messageId } = await sentTo("full@customer.example")
      await event("bounced", messageId, "full@customer.example", { bounce: { type: "soft" } })
      await event("bounced", messageId, "full@customer.example", { bounce: { type: "soft" } })
      await expect.poll(async () => (await status(message)).status, { timeout: 8000 }).toBe("bounced")
      await expect.poll(() => blocked("full@customer.example")).toBe(expected)
    }
    const { messageId } = await sentTo("angry@customer.example")
    await event("complained", messageId, "angry@customer.example")
    await expect.poll(() => blocked("angry@customer.example"), { timeout: 8000 }).toBe("complaint")
  })

  it("that come as a mail count only from a confirmed sender", async () => {
    const { message } = await sentTo("dsn@customer.example")
    const dsn = (id: string) => mail({ from: "mailer-daemon@customer.example", subject: "Undelivered", id, text: "Final-Recipient: rfc822; dsn@customer.example\r\nStatus: 5.1.1" })
    expect(await deliver(dsn("<d1@x>"), { from: "x@evil.example" })).toEqual(["stored"])
    expect(await deliver(dsn("<d2@x>"), { from: "mailer-daemon@customer.example" })).toEqual(["not stored"])
    expect((await rows("SELECT status FROM messages WHERE id = ?", message))[0].status).toBe("bounced")
  })
})

describe("who may do what", () => {
  it("keeps viewers reading and members out of mailboxes and imports", async () => {
    await deliver(mail({ subject: "Roles" }))
    const { conversation_id: id } = await last()
    const viewer = await addUser("viewer@example.com", "viewer")
    const member = await addUser("member@example.com", "member")
    const page = await call(`/inbox/${id}`, { cookie: viewer.cookie })
    expect(page.status).toBe(200)
    expect(page.text).not.toContain('class="composer"')
    for (const [path, json] of [[`/inbox/${id}?reply`, { text: "x" }], [`/inbox/${id}?note`, { text: "x" }], [`/inbox/${id}?status`, { status: "closed" }], ["/replies?create", { title: "x", body: "x" }]] as const) expect((await act(path, json, viewer.cookie)).status, path).toBe(403)

    expect((await act(`/inbox/${id}?assign`, { assigneeId: member.id }, member.cookie)).status).toBe(303)
    expect((await conversation(id)).assignee_id).toBe(member.id)
    await act(`/inbox/${id}?assign`, { assigneeId: viewer.id }, member.cookie)
    expect((await conversation(id)).assignee_id).toBe(member.id)
    await act("/mailboxes?create", { address: "x@example.com", name: "X" }, member.cookie)
    expect(await rows("SELECT id FROM mailboxes")).toHaveLength(2)
    expect((await call("/import", { cookie: member.cookie })).status).toBe(403)
    expect((await call("/inbox")).headers.get("location")).toBe("/sign-in?next=%2Finbox")
  })

  it("never mails a note", async () => {
    await deliver(mail({ subject: "Noted" }))
    const { conversation_id: id } = await last()
    await act(`/inbox/${id}?note`, { text: "Difficult customer" }, cookie)
    expect(await last()).toMatchObject({ direction: "note", status: null })
    await act(`/inbox/${id}?reply`, { text: "Hello" }, cookie)
    expect(JSON.stringify(fake.sent())).not.toContain("Difficult")
  })
})

describe("working together", () => {
  const upload = async (name: string, content: string, as = cookie) => {
    const res = await post(`/api/uploads?name=${encodeURIComponent(name)}`, new TextEncoder().encode(content), { cookie: as, "content-type": "text/plain" })
    expect(res.status).toBe(200)
    return res.body.id as string
  }

  it("sends the writer's own files, also on a second try, and nobody else's", async () => {
    await deliver(mail({ subject: "Files please" }))
    const { conversation_id: id } = await last()
    const file = await upload("prijs €.txt", "hello")
    const member = await addUser("files@example.com", "member")
    await act(`/inbox/${id}?reply`, { text: "Mine?", files: [file] }, member.cookie)
    expect(fake.sent()).toHaveLength(0)

    fake.sendErrors.push({ code: "E_VALIDATION_ERROR", message: "no" })
    await act(`/inbox/${id}?reply`, { text: "Here", files: [file] }, cookie)
    await act(`/inbox/${id}?retry`, { id: (await last()).id }, cookie)
    const expected = [{ content: Buffer.from("hello").toString("base64"), filename: "prijs €.txt", type: "text/plain", disposition: "attachment" }]
    expect(fake.sent().map((s) => s.attachments)).toEqual([expected, expected])
    const [stored] = await rows("SELECT id FROM attachments WHERE message_id = ?", (await last()).id)
    expect((await call(`/api/attachments/${stored.id}`, { cookie })).text).toBe("hello")

    const viewer = await addUser("files-viewer@example.com", "viewer")
    expect((await post("/api/uploads?name=x", new Uint8Array(1), { cookie: viewer.cookie })).status).toBe(403)
    expect((await post("/api/uploads?name=x", new Uint8Array(1), {})).status).toBe(401)
    // It answers without reading the file, so the sending side can also see a closed connection.
    await expect.poll(() => post("/api/uploads?name=x", new Uint8Array(15 * 1024 * 1024 + 1), { cookie }).then((r) => r.status, () => null), { timeout: 8000 }).toBe(413)
  })

  it("holds an answer back when there is a newer mail than the writer saw", async () => {
    await deliver(mail({ subject: "Race", id: "<race@customer.example>" }))
    const { conversation_id: id, id: seen } = await last()
    await act(`/inbox/${id}?note`, { text: "A note doesn't count" }, cookie)
    await act(`/inbox/${id}?reply`, { text: "First", seen }, cookie)
    await act(`/inbox/${id}?reply`, { text: "Second", seen }, cookie)
    expect(fake.sent()).toHaveLength(1)
    await act(`/inbox/${id}?reply`, { text: "Second", seen: (await last()).id }, cookie)
    expect(fake.sent()).toHaveLength(2)
  })

  it("says who else is writing, until they stop or send", async () => {
    await deliver(mail({ subject: "Busy" }))
    const { conversation_id: id } = await last()
    const sam = await addUser("sam@example.com", "member")
    const write = async (writing: boolean, as: string) => (await act(`/api/writing/${id}`, { writing }, as)).body.names
    expect(await write(true, sam.cookie)).toEqual([])
    expect(await write(true, cookie)).toEqual(["sam"])
    expect(await write(true, sam.cookie)).toEqual(["owner"])
    await act(`/inbox/${id}?reply`, { text: "Done" }, cookie)
    expect(await write(false, sam.cookie)).toEqual([])
    expect(await write(false, cookie)).toEqual([])
  })

  it("tags a conversation, and lists by tag", async () => {
    await deliver(mail({ subject: "Tagged one" }))
    const { conversation_id: id } = await last()
    await deliver(mail({ subject: "Tagged two" }))
    const { conversation_id: other } = await last()
    await act(`/inbox/${id}?tag`, { tag: " Bug " }, cookie)
    await act(`/inbox/${other}?tag`, { tag: "bug" }, cookie)
    await act(`/inbox/${other}?tag`, { tag: "bug" }, cookie)
    expect(await rows("SELECT tag FROM conversation_tags")).toEqual([{ tag: "Bug" }, { tag: "Bug" }])
    await act(`/inbox/${other}?untag`, { tag: "Bug" }, cookie)
    const list = visible((await call("/inbox?tag=Bug", { cookie })).text)
    expect([list.includes("Tagged one"), list.includes("Tagged two")]).toEqual([true, false])
  })
})

it("has a text for every error a page can get", () => {
  const code = readdirSync("lib", { recursive: true, encoding: "utf8" }).filter((f) => f.endsWith(".ts")).map((f) => readFileSync(`lib/${f}`, "utf8")).join("")
  const codes = [...code.matchAll(/accessError\(\d+, "[^"]*", "([A-Z_]+)"|refuse\("([A-Z_]+)"/g)].map((m) => m[1] ?? m[2])
  expect(codes.length).toBeGreaterThan(5)
  expect(codes.filter((c) => !(`error.${c}` in i18n.messages))).toEqual([])
})

describe("the list", () => {
  it("searches, and opens a snoozed conversation when its time has come", async () => {
    await deliver(mail({ subject: "Snoozer", text: "needle 100% here" }))
    const { conversation_id: id } = await last()
    const has = async (query: string) => visible((await call(`/inbox?${query}`, { cookie })).text).includes("Snoozer")
    expect(await has("q=needle+100%25")).toBe(true)
    expect(await has("q=needle+1000")).toBe(false)
    await act(`/inbox/${id}?status`, { status: "snoozed", until: Date.now() + 1500 }, cookie)
    expect([await has("q=Snoozer"), await has("q=Snoozer&view=snoozed")]).toEqual([false, true])
    await new Promise((resolve) => setTimeout(resolve, 1600))
    expect([await has("q=Snoozer"), await has("q=Snoozer&view=snoozed")]).toEqual([true, false])
  })
})
