// The chat widget's public routes on the built Worker: which websites, how
// often, and what a visitor's token opens.
import { beforeAll, beforeEach, describe, expect, it } from "vitest"
import { fake } from "./fake.ts"
import { call, owner, rows, visible } from "./harness.ts"
import { crlf, deliver } from "./mails.ts"

const website = "https://www.park.example"
const at = (path: string, mailbox = "support@example.com") => `/api/widget${path}?mailbox=${encodeURIComponent(mailbox)}`
const as = (token?: string, origin = website) => ({ origin, ...(token ? { authorization: `Bearer ${token}` } : {}) })
const start = (email: string, text: string) => call(at("/chat"), { method: "POST", json: { email, text }, headers: as() })
const read = (token: string) => call(at("/chat"), { headers: as(token) })
const write = (token: string, text: string) => call(at("/messages"), { method: "POST", json: { text }, headers: as(token) })
const act = (path: string, json: unknown) => call(path, { method: "POST", json, cookie })
const newest = async () => (await rows("SELECT * FROM conversations ORDER BY created_at DESC, rowid DESC LIMIT 1"))[0]
const texts = (res: { body: any }) => res.body.messages.map((m: any) => `${m.from}: ${m.text}`)
const mail = (o: { to: string; from: string; subject: string; text: string }) => deliver(crlf(`From: ${o.from}`, `Subject: ${o.subject}`, `Message-ID: <${crypto.randomUUID()}@mail.example>`, "Content-Type: text/plain", "", o.text), { to: o.to, from: o.from })

let cookie: string
beforeAll(async () => {
  cookie = (await owner()).cookie
  const box = { inboundAddress: "", signature: "Team Support" }
  expect((await act("/mailboxes?create", { ...box, address: "support@example.com", name: "Support", websites: "www.park.example/contact\nhttps://shop.example:8443\nhttp://localhost:4000" })).status).toBe(303)
  expect((await act("/mailboxes?create", { ...box, address: "billing@example.com", name: "Billing", websites: "https://billing.example" })).status).toBe(303)
  expect((await act("/mailboxes?create", { ...box, address: "quiet@example.com", name: "Quiet" })).status).toBe(303)
})
beforeEach(() => {
  fake.requests.length = 0
  fake.sendErrors.length = 0
})

describe("the websites of a mailbox", () => {
  it("are kept as origins, with https", async () => {
    expect(JSON.parse((await rows("SELECT websites FROM mailboxes WHERE address = 'support@example.com'"))[0].websites)).toEqual([website, "https://shop.example:8443", "http://localhost:4000"])
    for (const websites of ["http://www.park.example", "javascript:alert(1)", "https://*.example.com", "https://"]) {
      const res = await act("/mailboxes?create", { address: "bad@example.com", name: "Bad", websites })
      expect(res.text, websites).toContain("Not a website with https")
    }
    expect(await rows("SELECT id FROM mailboxes WHERE address = 'bad@example.com'")).toEqual([])
  })

  it("are the only ones that get an answer", async () => {
    const ok = await call(at(""), { headers: as() })
    expect(ok.status).toBe(200)
    expect(ok.headers.get("access-control-allow-origin")).toBe(website)
    expect(ok.headers.get("vary")).toMatch(/origin/i)
    expect(ok.headers.get("access-control-allow-credentials")).toBeNull()

    const before = (await rows("SELECT id FROM conversations")).length
    const refused: [string, string][] = [
      ["https://evil.example", "support@example.com"],
      ["http://www.park.example", "support@example.com"],
      ["https://www.park.example.evil.example", "support@example.com"],
      ["null", "support@example.com"],
      ["", "support@example.com"],
      [website, "billing@example.com"],
      [website, "quiet@example.com"],
      [website, "nobody@example.com"],
      [website, ""],
    ]
    for (const [origin, mailbox] of refused) {
      for (const res of [
        await call(at("", mailbox), { headers: as(undefined, origin) }),
        await call(at("/chat", mailbox), { method: "OPTIONS", headers: as(undefined, origin) }),
        await call(at("/chat", mailbox), { method: "POST", json: { email: "a@b.example", text: "x" }, headers: as(undefined, origin) }),
      ]) {
        expect(res.status, `${origin} ${mailbox}`).toBe(403)
        // The same words whether or not the mailbox exists.
        expect(res.body).toEqual({ error: "This website can't use this chat", code: "WEBSITE_NOT_ALLOWED" })
        expect(res.headers.get("access-control-allow-origin")).toBeNull()
      }
    }
    expect(await rows("SELECT id FROM conversations")).toHaveLength(before)
  })

  it("may send the token along", async () => {
    const res = await call(at("/messages"), { method: "OPTIONS", headers: { ...as(), "access-control-request-method": "POST", "access-control-request-headers": "authorization,content-type" } })
    expect(res.status).toBe(204)
    expect(res.headers.get("access-control-allow-origin")).toBe(website)
    expect(res.headers.get("access-control-allow-headers")).toBe("authorization, content-type")
  })
})

describe("a chat", () => {
  it("becomes a conversation, and its answer is in the widget and in a mail", async () => {
    const started = await start("Vera@Visitor.example", "Is the pool open?\nWe come in May.")
    expect(started.status).toBe(200)
    expect(started.headers.get("cache-control")).toContain("no-store")
    const { token } = started.body
    expect(token).toMatch(/^[0-9a-f]{64}$/)

    const row = await newest()
    expect(row).toMatchObject({ subject: "Is the pool open? We come in May.", status: "open", unread: 1, website })
    // Only its hash is stored.
    expect(JSON.stringify(row)).not.toContain(token)
    await act(`/inbox/${row.id}?note`, { text: "Secret note" })
    fake.sendErrors.push({ code: "E_VALIDATION_ERROR", message: "no" })
    await act(`/inbox/${row.id}?reply`, { text: "This one fails." })
    expect(texts(await read(token))).toEqual(["visitor: Is the pool open?\nWe come in May."])

    expect((await act(`/inbox/${row.id}?reply`, { text: "Yes, from April." })).status).toBe(303)
    expect(fake.sent().at(-1)).toMatchObject({ from: { email: "support@example.com" }, to: "vera@visitor.example" })
    const answered = await read(token)
    expect(texts(answered)).toEqual(["visitor: Is the pool open?\nWe come in May.", "team: Yes, from April."])
    // What goes to someone else stays out of it.
    const [typed] = await rows("SELECT id FROM messages WHERE conversation_id = ? AND direction = 'in'", row.id)
    await act(`/inbox/${row.id}?forward`, { id: typed.id, to: "supplier@parts.example", text: "Odd visitor" })
    expect(fake.sent().at(-1)).toMatchObject({ to: "supplier@parts.example" })
    expect(texts(await read(token))).toEqual(texts(answered))
    // Nothing about who works here, and no ids.
    expect(answered.text).not.toContain("owner")
    expect(answered.text).not.toContain(row.id)

    await act(`/inbox/${row.id}?status`, { status: "closed" })
    expect(texts(await write(token, "Thanks!")).at(-1)).toBe("visitor: Thanks!")
    expect(await newest()).toMatchObject({ id: row.id, status: "open", unread: 1, preview: "Thanks!" })
  })

  it("is marked for the team as typed by someone nobody checked", async () => {
    await start("claims@visitor.example", "It is me")
    const page = visible((await call(`/inbox/${(await newest()).id}`, { cookie })).text)
    expect(page).toContain("Started in the chat on www.park.example")
    expect(page).toContain("Nobody checked that this address is theirs")
  })

  it("runs the team's rules, but never mails the address by itself", async () => {
    await act("/replies?create", { title: "Hello", body: "We got your message." })
    const [{ id: hello }] = await rows("SELECT id FROM saved_replies WHERE title = 'Hello'")
    for (const [trigger, tag] of [["new", "chat-new"], ["reply", "chat-reply"]]) expect((await act("/rules?create", { name: tag, trigger, match: "all", conditions: [], actions: [{ type: "tag", value: tag }, { type: "reply", value: hello }], last: false })).status).toBe(303)
    fake.requests.length = 0
    const { token } = (await start("ruled@visitor.example", "Hello")).body
    const { id } = await newest()
    const tags = async () => (await rows("SELECT tag FROM conversation_tags WHERE conversation_id = ? ORDER BY tag", id)).map((r) => r.tag)
    expect(await tags()).toEqual(["chat-new"])
    await write(token, "Anyone?")
    expect(await tags()).toEqual(["chat-new", "chat-reply"])
    expect(fake.sent()).toEqual([])
    await rows("DELETE FROM rules")
  })

  it("checks what a visitor sends", async () => {
    const before = (await rows("SELECT id FROM messages")).length
    for (const json of [{ email: "nope", text: "x" }, { email: "a@b.example", text: "   " }, { email: "a@b.example", text: "x".repeat(5001) }, { email: "a@b.example" }, { text: "x" }, []]) {
      const res = await call(at("/chat"), { method: "POST", json, headers: as() })
      expect(res.status, JSON.stringify(json).slice(0, 60)).toBe(400)
      expect(res.headers.get("access-control-allow-origin")).toBe(website)
    }
    expect((await start("a@b.example", "x".repeat(40_000))).status).toBe(413)
    expect(await rows("SELECT id FROM messages")).toHaveLength(before)
  })
})

describe("a visitor's token", () => {
  it("opens their own conversation and no other", async () => {
    const one = (await start("one@visitor.example", "First")).body.token
    const two = (await start("two@visitor.example", "Second")).body.token
    expect(texts(await read(one))).toEqual(["visitor: First"])
    expect(texts(await read(two))).toEqual(["visitor: Second"])

    const { id } = await newest()
    for (const bad of ["", "0".repeat(64), id, `${two} `.repeat(2), (await rows("SELECT visitor_hash FROM conversations WHERE id = ?", id))[0].visitor_hash]) {
      expect((await read(bad)).status, bad).toBe(404)
      expect((await write(bad, "x")).status, bad).toBe(404)
    }
    // Nor in another mailbox, on a website that may use that one.
    const elsewhere = await call(at("/chat", "billing@example.com"), { headers: as(one, "https://billing.example") })
    expect(elsewhere.status).toBe(404)
    // And it is no way into the inbox.
    expect((await call("/api/me", { headers: { authorization: `Bearer ${one}` } })).status).toBe(401)
  })

  it("stops working 30 days after the last message, and when the website is taken off the list", async () => {
    const { token } = (await start("old@visitor.example", "Hello")).body
    await rows("UPDATE conversations SET last_message_at = ? WHERE id = ?", Date.now() - 31 * 86_400_000, (await newest()).id)
    expect((await read(token)).status).toBe(404)

    const gone = await call(at("/chat", "billing@example.com"), { method: "POST", json: { email: "b@visitor.example", text: "Hi" }, headers: as(undefined, "https://billing.example") })
    await rows("UPDATE mailboxes SET websites = '[]' WHERE address = 'billing@example.com'")
    expect((await call(at("/chat", "billing@example.com"), { headers: as(gone.body.token, "https://billing.example") })).status).toBe(403)
  })
})

describe("an address a visitor only typed", () => {
  it("never shows older conversations of that address, nor joins them", async () => {
    await mail({ to: "support@example.com", from: "real@owner.example", subject: "My invoice", text: "Private question" })
    const older = await newest()
    await act(`/inbox/${older.id}?reply`, { text: "Private answer" })

    const chat = await start("real@owner.example", "Re: My invoice")
    expect(texts(chat)).toEqual(["visitor: Re: My invoice"])
    expect(chat.text).not.toContain("Private")
    expect((await newest()).id).not.toBe(older.id)
    expect(await rows("SELECT id FROM messages WHERE conversation_id = ?", older.id)).toHaveLength(2)
  })

  it("never shows what the address's owner mails back, or the answers to that", async () => {
    const { token } = (await start("victim@owner.example", "Please send me my booking")).body
    const { id } = await newest()
    await act(`/inbox/${id}?reply`, { text: "Which booking?" })
    const replyTo = fake.sent().at(-1).replyTo.email
    await mail({ to: replyTo, from: "victim@owner.example", subject: "Re: Please", text: "Booking 1234, my address is Secret Lane 1" })
    expect((await rows("SELECT id FROM messages WHERE conversation_id = ?", id))).toHaveLength(3)
    await act(`/inbox/${id}?reply`, { text: "Here is booking 1234" })

    const seen = await read(token)
    expect(seen.body.byMail).toBe(true)
    expect(texts(seen)).toEqual(["visitor: Please send me my booking", "team: Which booking?"])
    const refused = await write(token, "And now?")
    expect([refused.status, refused.body.code]).toEqual([409, "CONTINUES_BY_MAIL"])
  })

  it("doesn't get the owner's new mail by guessing its subject", async () => {
    await start("guess@owner.example", "Invoice")
    const chat = await newest()
    await mail({ to: "support@example.com", from: "guess@owner.example", subject: "Re: Invoice", text: "Mine" })
    expect((await newest()).id).not.toBe(chat.id)
  })
})

describe("the limits", () => {
  const from = (ip: string) => ({ ...as(), "cf-connecting-ip": ip })
  // A minute can turn in between, which starts a new count: twice the limit is always enough to meet it.
  const until429 = async (send: (i: number) => ReturnType<typeof call>, limit: number) => {
    for (let i = 0; i <= limit * 2; i++) {
      const res = await send(i)
      if (res.status === 429) return { res, passed: i }
    }
    throw new Error("never limited")
  }

  it("stop one address that keeps writing, and nobody else", async () => {
    const send = (ip: string) => call(at("/chat"), { method: "POST", json: { email: "spam@visitor.example", text: "Buy" }, headers: from(ip) })
    const { res, passed } = await until429(() => send("198.51.100.7"), 10)
    expect(passed).toBeGreaterThanOrEqual(10)
    expect(res.body.code).toBe("RATE_LIMITED")
    expect(res.headers.get("retry-after")).toBe("60")
    // The widget can read why.
    expect(res.headers.get("access-control-allow-origin")).toBe(website)
    expect((await send("198.51.100.8")).status).toBe(200)
  })

  it("count an IPv6 network as one, and stop reading and guessing too", async () => {
    await until429((i) => call(at("/chat"), { method: "POST", json: {}, headers: from(`2001:db8:1:2::${(i + 1).toString(16)}`) }), 10)
    const { res } = await until429(() => call(at("/chat"), { headers: { ...from("198.51.100.9"), authorization: `Bearer ${"0".repeat(64)}` } }), 120)
    expect(res.status).toBe(429)
  })
})

describe("the script", () => {
  it("is public, and its texts follow the website's language", async () => {
    const script = await call("/widget.js")
    expect(script.status).toBe(200)
    expect(script.headers.get("content-type")).toContain("javascript")

    const [en, nl] = await Promise.all(["en-GB", "nl"].map((lang) => call(`${at("")}&lang=${lang}`, { headers: as() })))
    expect(en!.body).toMatchObject({ name: "Support", lang: "en", texts: { send: "Send" }, files: { one: "1 file is in the mail we sent you.", more: "# files are in the mail we sent you." } })
    expect(nl!.body).toMatchObject({ lang: "nl", texts: { send: "Versturen" }, errors: { RATE_LIMITED: expect.stringContaining("minuut") } })
    // Every text the script uses is there.
    for (const [, key] of script.text.matchAll(/\btexts\.(\w+)/g)) expect(en!.body.texts, key).toHaveProperty(key!)
  })

  it("is on the Mailboxes page with the mailbox's own address", async () => {
    expect((await call("/mailboxes", { cookie })).text).toContain("https://shop.example:8443")
  })
})
