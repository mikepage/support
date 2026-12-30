// The icon of a sender's website (lib/site-icon.ts), with a stand-in for the internet.
import { afterAll, beforeAll, beforeEach, expect, it } from "vitest"
import { db } from "void/db"
import { createTestEnv, type TestEnv } from "void/testing"
import { contacts, conversations, mailboxes, messages } from "../db/schema.ts"
import { companyDomain } from "../lib/sender-domain.ts"
import { findIcon, siteIcon } from "../lib/site-icon.ts"

const png = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 1, 2, 3])
let asked: string[]
let sites: Record<string, () => Response>
const ask = async (url: string) => {
  asked.push(url)
  const site = sites[url]
  if (!site) throw new TypeError("no such name")
  return site()
}
const page = (html: string) => () => new Response(html)
const to = (location: string) => () => new Response(null, { status: 302, headers: { location } })

let t: TestEnv
beforeAll(async () => {
  t = await createTestEnv()
})
beforeEach(async () => {
  await t.reset()
  asked = []
  sites = {}
})
afterAll(() => t?.dispose())
const me = { userId: "me", role: "member" } as const

it("knows a company's address from a personal one", () => {
  for (const [email, domain] of [["a@park.nl", "park.nl"], ["A@Mail.Park.NL", "mail.park.nl"], ["a@gmail.com", null], ["a@hotmail.nl", null], ["a@yahoo.co.uk", null], ["a@ziggo.nl", null], ["a@localhost", null], ["a@127.0.0.1", null], ["a@10.0.0.1:80", null], ["a@db.internal", null], ["a@park.nl/x", null], ["", null], [null, null]] as const) expect(companyDomain(email), String(email)).toBe(domain)
})

it("takes the icon the page names, the large one first, also after a redirect", async () => {
  sites = {
    "https://park.nl/": to("https://www.park.nl/nl"),
    "https://www.park.nl/nl": page(`<link rel="icon" href="/small.png"><link href='big.png?a=1&amp;b=2' rel='apple-touch-icon'>`),
    "https://www.park.nl/big.png?a=1&b=2": () => new Response(png),
  }
  expect(await findIcon("park.nl", ask)).toEqual({ bytes: png, type: "image/png" })
})

it("never leaves the public internet, and takes only a small picture", async () => {
  sites = { "https://park.nl/": to("http://park.nl/"), "https://www.park.nl/": to("https://127.0.0.1/") }
  expect(await findIcon("park.nl", ask)).toBeNull()
  expect(asked).toEqual(["https://park.nl/", "https://www.park.nl/"])

  sites = {
    "https://park.nl/": page(`<link rel="icon" href="https://db.internal/x.png"><link rel="icon" href="/page.png"><link rel="icon" href="/x.svg">`),
    "https://park.nl/page.png": page("<svg onload=alert(1)>"),
    "https://park.nl/favicon.ico": () => new Response(new Uint8Array(200_000).fill(1)),
  }
  asked = []
  expect(await findIcon("park.nl", ask)).toBeNull()
  expect(asked).toEqual(["https://park.nl/", "https://park.nl/page.png", "https://park.nl/favicon.ico"])
})

it("asks only the site of someone we wrote to, and only once", async () => {
  const icon = () => t.run(() => siteIcon(me, "park.nl", ask))
  sites = { "https://park.nl/": page(""), "https://park.nl/favicon.ico": () => new Response(png) }
  await t.run(async () => {
    const at = new Date()
    await db.insert(mailboxes).values({ id: "m", address: "s@x.example", inboundAddress: "s@x.example", name: "S" })
    await db.insert(contacts).values({ id: "p", email: "ada@park.nl" })
    await db.insert(conversations).values({ id: "c", mailboxId: "m", contactId: "p", subject: "Hi", lastMessageAt: at })
    await db.insert(messages).values({ conversationId: "c", mailboxId: "m", direction: "in", fromEmail: "ada@park.nl", text: "Hi", createdAt: at })
  })
  expect(await icon()).toBeNull()
  expect(asked).toEqual([])

  await t.run(() => db.insert(messages).values({ conversationId: "c", mailboxId: "m", direction: "out", toEmail: "Ada@park.nl", text: "Hello", createdAt: new Date() }))
  expect((await icon())?.type).toBe("image/png")
  expect((await icon())?.type).toBe("image/png")
  expect(asked).toHaveLength(2)
})

it("remembers that there is no icon", async () => {
  await t.run(async () => {
    await db.insert(mailboxes).values({ id: "m", address: "s@x.example", inboundAddress: "s@x.example", name: "S" })
    await db.insert(contacts).values({ id: "p", email: "ada@park.nl" })
    await db.insert(conversations).values({ id: "c", mailboxId: "m", contactId: "p", subject: "Hi", lastMessageAt: new Date() })
    await db.insert(messages).values({ conversationId: "c", mailboxId: "m", direction: "out", toEmail: "ada@park.nl", text: "Hello", createdAt: new Date() })
  })
  for (let i = 0; i < 2; i++) expect(await t.run(() => siteIcon(me, "park.nl", ask))).toBeNull()
  expect(asked).toHaveLength(2)
})
