// A mailbox's signature in HTML, on the built Worker.
import { beforeAll, beforeEach, describe, expect, it } from "vitest"
import { pastedSignature, readSignature } from "../lib/signature.ts"
import { fake } from "./fake.ts"
import { call, owner, rows } from "./harness.ts"
import { act, deliver, last, mail } from "./mails.ts"

const signature = '<p>Kind regards,</p><table><tr><td><img src="https://example.com/logo.png" alt=""></td><td><b style="color:#0af">Team Support</b><br><a href="https://example.com">example.com</a></td></tr></table>'
const plain = /Kind regards,\s+Team Support\s+example\.com/

describe("reading a signature", () => {
  it("keeps text as it is, and gives HTML a version in text", () => {
    expect(readSignature("Bye,\nTeam 1 < 2")).toEqual({ signature: "Bye,\nTeam 1 < 2", signatureHtml: "" })
    const read = readSignature(signature)
    expect(read).toMatchObject({ signature: expect.stringMatching(plain), signatureHtml: signature })
  })

  it("leaves out what runs or has no place in a mail", () => {
    const read = readSignature('<html><head><title>x</title></head><body onload="a()"><!-- c --><script>alert(1)</script><p onclick=\'b()\' class="k">Bye</p><a href="javascript:alert(1)">site</a></body></html>')
    expect(read).toEqual({ signature: "Bye\nsite", signatureHtml: "<p>Bye</p><a>site</a>" })
  })

  it("refuses pictures without a web address, and one without text", () => {
    for (const src of ["data:image/png;base64,AAAA", "cid:logo", "http://example.com/a.png"]) expect(readSignature(`<p>Bye</p><img width="4" src="${src}">`)).toHaveProperty("problem")
    expect(readSignature('<img src="https://example.com/a.png">')).toHaveProperty("problem")
  })

  it("takes a pasted one with its layout, but not plain text or HTML code", () => {
    expect(pastedSignature(signature, "Kind regards")).toBe(signature)
    expect(pastedSignature("<span>Bye</span>", "Bye")).toBeNull()
    expect(pastedSignature("<span style='color:red'>&lt;p>", "<p>Bye</p>")).toBeNull()
  })
})

describe("under a mail", () => {
  let cookie: string
  let mailboxId: string
  beforeAll(async () => {
    cookie = (await owner()).cookie
    expect((await act("/mailboxes?create", { address: "support@example.com", inboundAddress: "support@in.example.com", name: "Support", signature }, cookie)).status).toBe(303)
    mailboxId = (await rows("SELECT id FROM mailboxes"))[0].id
  })
  beforeEach(() => void (fake.requests.length = 0))
  const received = async () => {
    await deliver(mail({ text: "It is cold." }))
    return last()
  }

  it("goes with a new mail, an answer and a forwarded one: HTML in the one part, text in the other", async () => {
    const { conversation_id: id, id: original } = await received()
    await act("/inbox/new?compose", { mailboxId, to: "bob@example.net", subject: "Hi", text: "New <one>" }, cookie)
    await act(`/inbox/${id}?reply`, { text: "Answer" }, cookie)
    await act(`/inbox/${id}?forward`, { id: original, to: "bob@example.net", text: "Look" }, cookie)
    const sent = fake.sent()
    expect(sent).toHaveLength(3)
    for (const [i, typed] of ["New &lt;one&gt;", "Answer", "Look"].entries()) {
      expect(sent[i].html).toContain(`${typed}`)
      expect(sent[i].html.split(signature)).toHaveLength(2)
      expect(sent[i].html.indexOf(signature)).toBeGreaterThan(sent[i].html.indexOf(typed))
      expect(sent[i].html.match(/Team Support/g)).toHaveLength(1)
      expect(sent[i].text).toMatch(plain)
      expect(sent[i].text).not.toContain("<table")
    }
    // The mail that is sent on comes after it.
    expect(sent[2].html.indexOf("It is cold.")).toBeGreaterThan(sent[2].html.indexOf(signature))
  })

  it("can be left out of one mail, and a mail taken back remembers that", async () => {
    const { conversation_id: id } = await received()
    await act(`/inbox/${id}?reply`, { text: "Short", signed: false }, cookie)
    expect(fake.sent()[0]).toMatchObject({ text: "Short", html: expect.not.stringContaining("Team Support") })
    for (const signed of [true, false]) {
      await act(`/inbox/${id}?reply`, { text: "Wait", hold: true, signed }, cookie)
      expect((await call(`/api/undo/${(await last()).id}`, { method: "POST", cookie })).body).toMatchObject({ text: "Wait", signed })
    }
  })

  it("comes back as HTML to edit, and a wrong one is refused", async () => {
    expect((await call("/mailboxes", { cookie })).text).toContain("logo.png")
    const bad = await act("/mailboxes?update", { id: mailboxId, address: "support@example.com", inboundAddress: "support@in.example.com", name: "Support", signature: '<p>Bye</p><img src="data:image/png;base64,AA">' }, cookie)
    expect(bad.status).not.toBe(303)
    expect((await rows("SELECT signature_html FROM mailboxes"))[0].signature_html).toBe(signature)
  })
})
