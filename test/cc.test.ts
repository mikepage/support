// Cc, Bcc and forwarding, through the built Worker's email handler and pages.
import { beforeAll, beforeEach, describe, expect, it } from "vitest"
import { copiesFor, othersOn, parseAddresses } from "../lib/mail/recipients.ts"
import { fake } from "./fake.ts"
import { addUser, call, enqueue, owner, rows, visible } from "./harness.ts"
import { act, crlf, deliver, last, mail } from "./mails.ts"

let cookie: string
beforeAll(async () => {
  cookie = (await owner()).cookie
  await act("/mailboxes?create", { address: "support@example.com", inboundAddress: "support@in.example.com", name: "Support", signature: "Team Support" }, cookie)
  await act("/mailboxes?create", { address: "billing@example.com", inboundAddress: "", name: "Billing", signature: "" }, cookie)
})
beforeEach(() => {
  fake.requests.length = 0
  fake.sendErrors.length = 0
})
const received = async (o: Parameters<typeof mail>[0] = {}, how?: Parameters<typeof deliver>[1]) => {
  expect(await deliver(mail(o), how)).toEqual(["stored"])
  return last()
}
const lists = (row: { cc: string; bcc: string }) => ({ cc: JSON.parse(row.cc), bcc: JSON.parse(row.bcc) })
const pageOf = async (id: string, as = cookie) => (await call(`/inbox/${id}`, { cookie: as })).text

describe("the people in Cc", () => {
  it("are kept from a received mail, without the sender and our own mailboxes", async () => {
    const row = await received({ subject: "Copied", headers: ["Cc: Bob <Bob@customer.example>, billing@example.com, ada@customer.example, support+t_0123456789abcdef01234567@in.example.com, Team: carol@customer.example, bob@customer.example;"] })
    expect(lists(row)).toEqual({ cc: ["bob@customer.example", "carol@customer.example"], bcc: [] })
    expect(visible(await pageOf(row.conversation_id))).toContain("Also sent to bob@customer.example, carol@customer.example")
  })

  it("get an answer only when the writer has them there, each address once", async () => {
    const { conversation_id: id } = await received({ subject: "Copies", headers: ["Cc: bob@customer.example"] })
    await act(`/inbox/${id}?reply`, { text: "Only you" }, cookie)
    await act(`/inbox/${id}?reply`, { text: "All of you", cc: ["Bob@customer.example", "ada@customer.example", "support@example.com"], bcc: ["bob@customer.example", "boss@example.net"] }, cookie)
    const [one, two] = fake.sent()
    expect([one.cc, one.bcc]).toEqual([undefined, undefined])
    expect(two).toMatchObject({ to: "ada@customer.example", cc: ["bob@customer.example"], bcc: ["boss@example.net"] })
    // Only in the field for it: nothing the others can read.
    expect(JSON.stringify({ ...two, bcc: null })).not.toContain("boss@example.net")
    expect(lists(await last())).toEqual({ cc: ["bob@customer.example"], bcc: ["boss@example.net"] })

    const many = Array.from({ length: 21 }, (_, i) => `p${i}@example.net`)
    for (const cc of [["nope"], many]) await act(`/inbox/${id}?reply`, { text: "x", cc }, cookie)
    expect(fake.sent()).toHaveLength(2)
  })

  it("go along with a new mail and with a second try", async () => {
    fake.sendErrors.push({ code: "E_VALIDATION_ERROR", message: "no" })
    const [box] = await rows("SELECT id FROM mailboxes WHERE address = 'support@example.com'")
    await act("/inbox/new?compose", { mailboxId: box.id, to: "new@customer.example", cc: ["cc@customer.example"], bcc: ["bcc@customer.example"], subject: "Hello", text: "Hi" }, cookie)
    const failed = await last()
    await act(`/inbox/${failed.conversation_id}?retry`, { id: failed.id }, cookie)
    expect(fake.sent().map((s) => [s.to, s.cc, s.bcc])).toEqual(Array(2).fill(["new@customer.example", ["cc@customer.example"], ["bcc@customer.example"]]))
  })

  it("are filled in from the last mail, but never by a stranger or a forged sender", () => {
    const m = (o: object) => ({ direction: "in" as const, fromEmail: "ada@c.example", replyTo: null, toEmail: null, cc: [] as string[], bcc: [] as string[], authentic: true, automatic: false, forwardOf: null, ...o })
    const start = m({ cc: ["bob@c.example"] })
    const ada = (...more: object[]) => copiesFor("ada@c.example", [start, ...more.map(m)])
    expect(ada()).toEqual(["bob@c.example"])
    expect(ada({ fromEmail: "bob@c.example", cc: ["ada@c.example", "dave@c.example"] })).toEqual(["bob@c.example", "dave@c.example"])
    expect(ada({ fromEmail: "eve@evil.example", cc: ["eve2@evil.example"] })).toEqual(["bob@c.example"])
    expect(ada({ authentic: false, cc: ["eve@evil.example"] })).toEqual(["bob@c.example"])
    // Taken off by us, or someone we wrote to ourselves.
    expect(ada({ direction: "out", toEmail: "ada@c.example" })).toEqual([])
    expect(ada({ direction: "out", toEmail: "supplier@s.example", forwardOf: "x", cc: ["s2@s.example"] }, { fromEmail: "supplier@s.example" })).toEqual(["bob@c.example"])
  })

  it("are read from what someone types", () => {
    expect(parseAddresses("Ada <Ada@x.example>; bob@x.example, bob@x.example carol@x.example\n")).toEqual({ addresses: ["ada@x.example", "bob@x.example", "carol@x.example"], wrong: null })
    expect(parseAddresses("ada@x.example, bob").wrong).toBe("bob")
    expect(othersOn([Array.from({ length: 60 }, (_, i) => ({ address: `p${i}@x.example` })), undefined], [])).toHaveLength(20)
  })
})

describe("a bounce of a copy", () => {
  it("blocks that person, not the customer", async () => {
    const { conversation_id: id } = await received({ subject: "Bouncing copy" })
    await act(`/inbox/${id}?reply`, { text: "Hi", cc: ["gone@customer.example"], close: true }, cookie)
    const { id: sent, message_id: messageId } = await last()
    await enqueue("MAIL_EVENTS", { type: "cf.email.sending.message.bounced", payload: { messageId, recipient: "gone@customer.example", bounce: { type: "hard", reason: "550 unknown" } } } as never)
    await expect.poll(async () => (await rows("SELECT status, error FROM messages WHERE id = ?", sent))[0], { timeout: 8000 }).toEqual({ status: "bounced", error: "gone@customer.example: 550 unknown" })
    await expect.poll(() => rows("SELECT email, blocked FROM contacts WHERE blocked IS NOT NULL")).toEqual([{ email: "gone@customer.example", blocked: "hard_bounce" }])

    fake.requests.length = 0
    await act(`/inbox/${id}?reply`, { text: "Again", cc: ["gone@customer.example"] }, cookie)
    expect(fake.sent()).toHaveLength(0)
    await act(`/inbox/${id}?reply`, { text: "Just you" }, cookie)
    await act(`/inbox/${id}?unblock`, { email: "gone@customer.example" }, cookie)
    await act(`/inbox/${id}?reply`, { text: "Both", cc: ["gone@customer.example"] }, cookie)
    expect(fake.sent()).toHaveLength(2)
  })
})

describe("forwarding", () => {
  const withFiles = (subject: string) =>
    crlf(
      "From: Ada <ada@customer.example>", "To: support@example.com", "Cc: bob@customer.example", `Subject: ${subject}`, `Message-ID: <${crypto.randomUUID()}@customer.example>`, "MIME-Version: 1.0", 'Content-Type: multipart/mixed; boundary="x"', "",
      "--x", "Content-Type: text/html; charset=utf-8", "", "<html><head><title>T</title></head><body><p>It is <b>cold</b>.</p><img src=\"cid:pic\"></body></html>",
      "--x", 'Content-Type: image/png; name="pic.png"', "Content-ID: <pic>", 'Content-Disposition: inline; filename="pic.png"', "", "PIC",
      "--x", 'Content-Type: text/plain; name="log.txt"', 'Content-Disposition: attachment; filename="log.txt"', "", "LOG", "--x--", "",
    )

  it("sends the mail on with its files, and the answer comes back here", async () => {
    await deliver(withFiles("Heating"))
    const original = await last()
    const id = original.conversation_id
    expect((await act(`/inbox/${id}?forward`, { id: original.id, to: "Supplier@parts.example", bcc: ["boss@example.net"], text: "Can you look?" }, cookie)).status).toBe(303)
    const [sent] = fake.sent()
    expect(sent).toMatchObject({ to: "supplier@parts.example", bcc: ["boss@example.net"], subject: "Fwd: Heating" })
    expect(sent.cc).toBeUndefined()
    expect(sent.headers?.["In-Reply-To"]).toBeUndefined()
    expect(sent.text).toMatch(/^Can you look\?\n\nTeam Support\n\n-+ Forwarded message -+\nFrom: Ada <ada@customer\.example>\nDate: .+\nSubject: Heating\nTo: support@example\.com\nCc: bob@customer\.example\n\n/)
    expect(sent.html).toContain("<p>It is <b>cold</b>.</p>")
    expect(sent.html).not.toMatch(/<html|<title/)
    expect(sent.attachments.map((a: any) => [a.filename, a.disposition, a.contentId])).toEqual([["pic.png", "inline", "pic"], ["log.txt", "attachment", undefined]])

    const page = visible(await pageOf(id))
    expect(page).toContain("Forwarded")
    expect(page).toContain("Bcc: boss@example.net")

    await deliver(mail({ from: "supplier@parts.example", subject: "Re: Fwd: Heating" }), { to: sent.replyTo.email, from: "supplier@parts.example" })
    expect((await last()).conversation_id).toBe(id)
    // The next answer is still for the customer, and hers alone.
    fake.requests.length = 0
    await act(`/inbox/${id}?reply`, { text: "Fixed" }, cookie)
    expect(fake.sent()[0]).toMatchObject({ to: "ada@customer.example", subject: "Re: Heating" })
    expect(JSON.stringify(fake.sent())).not.toContain("supplier@")
  })

  it("leaves the files out when asked, but not a picture in the mail", async () => {
    await deliver(withFiles("Without files"))
    const { id, conversation_id: conversation } = await last()
    await act(`/inbox/${conversation}?forward`, { id, to: "supplier@parts.example", files: false }, cookie)
    expect(fake.sent()[0].attachments.map((a: any) => a.filename)).toEqual(["pic.png"])
  })

  it("is no answer to the customer", async () => {
    const { id, conversation_id: conversation } = await received({ subject: "Still waiting" })
    const waiting = async () => [...(await call("/reports", { cookie })).text.matchAll(/data-stat=[^>]*>([^<]*)</g)].map((m) => m[1])
    const before = await waiting()
    await act(`/inbox/${conversation}?forward`, { id, to: "supplier@parts.example" }, cookie)
    expect((await last()).status).toBe("sent")
    expect(await waiting()).toEqual(before)
    await act(`/inbox/${conversation}?reply`, { text: "Hi" }, cookie)
    expect(await waiting()).not.toEqual(before)
  })

  it("never sends a note, another conversation's mail, or anything for a viewer", async () => {
    const other = await received({ subject: "Other" })
    const { id, conversation_id: conversation } = await received({ subject: "Guarded" })
    await act(`/inbox/${conversation}?note`, { text: "Secret" }, cookie)
    const note = await last()
    for (const wrong of [note.id, other.id, "nope"]) await act(`/inbox/${conversation}?forward`, { id: wrong, to: "supplier@parts.example" }, cookie)
    await act(`/inbox/${conversation}?forward`, { id, to: "support@example.com" }, cookie)
    const viewer = await addUser("cc-viewer@example.com", "viewer")
    expect((await act(`/inbox/${conversation}?forward`, { id, to: "supplier@parts.example" }, viewer.cookie)).status).toBe(403)
    expect(fake.sent()).toHaveLength(0)
  })
})
