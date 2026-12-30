// Companies on the built Worker: made by the mail, changed on the pages, imported.
import { beforeAll, describe, expect, it } from "vitest"
import { addUser, call, origin, owner, rows, visible } from "./harness.ts"
import { act, deliver, last, mail } from "./mails.ts"

let cookie: string
let member: { cookie: string }
let viewer: { cookie: string }
const from = async (address: string, subject = "Hello") => {
  expect(await deliver(mail({ from: `Someone <${address}>`, subject }), { from: address })).toEqual(["stored"])
  return last()
}
const companyOf = async (address: string) => (await rows("SELECT c.* FROM contacts p JOIN companies c ON c.id = p.company_id WHERE p.email = ?", address))[0]
const upload = (csv: string, as = cookie) => call("/api/companies/import", { method: "POST", json: { csv }, cookie: as })
const fields = { name: "", description: "", industry: "", phone: "", city: "", country: "", customerNumber: "" }

beforeAll(async () => {
  cookie = (await owner()).cookie
  member = await addUser("sam@example.com", "member")
  viewer = await addUser("vic@example.com", "viewer")
  await act("/mailboxes?create", { address: "support@example.com", inboundAddress: "support@in.example.com", name: "Support" }, cookie)
})

describe("a company from the mail", () => {
  it("is made once per domain, also for a part of it, and not for public mail, ours or a machine", async () => {
    await from("ann@park.nl")
    await from("bob@park.nl")
    await from("eve@mail.park.nl")
    for (const other of ["ada@gmail.com", "ada@outlook.com", "colleague@example.com", "no-reply@shop.nl", "a@seller.co.uk", "b@buyer.co.uk"]) await from(other)
    expect((await rows("SELECT domain, name FROM companies ORDER BY domain"))).toEqual([{ domain: "buyer.co.uk", name: "buyer.co.uk" }, { domain: "park.nl", name: "park.nl" }, { domain: "seller.co.uk", name: "seller.co.uk" }])
    expect((await companyOf("eve@mail.park.nl")).domain).toBe("park.nl")
    expect(await companyOf("ada@gmail.com")).toBeUndefined()
  })

  it("is in the list, on its page, in the side panel and in the search, for everyone with a role", async () => {
    const { id } = await companyOf("ann@park.nl")
    const list = visible((await call("/companies", { cookie: viewer.cookie })).text)
    expect(list).toContain("park.nl")
    expect(list).not.toContain("New company")
    expect(visible((await call(`/companies/${id}`, { cookie: viewer.cookie })).text)).toMatch(/bob@park.nl.*eve@mail.park.nl/)
    const mine = await from("ann@park.nl", "Pool closed")
    expect(visible((await call(`/inbox/${mine.conversation_id}`, { cookie })).text)).toMatch(/3 people, 4 open/)
    const only = visible((await call(`/inbox?company=${id}`, { cookie })).text)
    expect(only).toContain("Pool closed")
    expect(only).not.toContain("ada@gmail.com")
    expect((await call("/companies")).status).not.toBe(200)
    expect((await call("/companies/gone", { cookie })).status).toBe(404)
  })
})

it("keeps the chosen view when a conversation is opened from the list and marked read", async () => {
  const { conversation_id: id } = await last()
  const from = async (referer: string) => (await call(`/inbox/${id}?unread`, { method: "POST", json: { unread: false }, cookie, headers: { referer } })).headers.get("location")
  for (const page of ["/inbox", "/inbox/another", `/inbox/${id}`]) expect(await from(`${origin}${page}?view=all&company=c`)).toBe(`/inbox/${id}?view=all&company=c`)
  for (const page of [`${origin}/reports?view=all`, "https://other.example/inbox?view=all"]) expect(await from(page)).toBe(`/inbox/${id}`)
})

describe("changing one", () => {
  it("is for members, deleting for admins, and nothing for viewers", async () => {
    const { id } = await companyOf("ann@park.nl")
    for (const [what, data] of [["update", fields], ["refresh", {}], ["domain", { domain: "park.com" }], ["person", { email: "ada@gmail.com" }], ["leave", { id: "x" }], ["delete", {}]] as const) expect((await act(`/companies/${id}?${what}`, data, viewer.cookie)).status, what).toBe(403)
    expect((await act("/companies?create", { domain: "new.nl", name: "" }, viewer.cookie)).status).toBe(403)
    expect((await act(`/companies/${id}?delete`, {}, member.cookie)).status).toBe(403)
    expect((await upload("name;email\nX;x@x.nl", member.cookie)).status).toBe(403)
    expect((await act(`/companies/${id}?update`, { ...fields, name: "Park Zon", city: "Zeist" }, member.cookie)).status).toBe(303)
    expect(await companyOf("ann@park.nl")).toMatchObject({ name: "Park Zon", city: "Zeist" })
  })

  it("adds a person from Gmail, and who is taken out stays out", async () => {
    const { id } = await companyOf("ann@park.nl")
    expect((await act(`/companies/${id}?person`, { email: "ada@gmail.com" }, member.cookie)).status).toBe(303)
    expect((await companyOf("ada@gmail.com")).id).toBe(id)
    expect((await act(`/companies/${id}?person`, { email: "nobody@gmail.com" }, member.cookie)).body.code).toBe("NO_SUCH_PERSON")
    const [bob] = await rows("SELECT id FROM contacts WHERE email = 'bob@park.nl'")
    await act(`/companies/${id}?leave`, { id: bob.id }, member.cookie)
    await from("bob@park.nl")
    expect(await companyOf("bob@park.nl")).toBeUndefined()
  })

  it("merges the company that has the added domain", async () => {
    await from("ann@zon.nl")
    const { id } = await companyOf("ann@park.nl")
    for (const wrong of ["gmail.com", "in.example.com", "co.uk", "localhost"]) expect((await act(`/companies/${id}?domain`, { domain: wrong }, member.cookie)).body.code, wrong).toBe("COMPANY_DOMAIN")
    expect((await act(`/companies/${id}?domain`, { domain: "https://www.zon.nl/contact" }, member.cookie)).status).toBe(303)
    expect((await companyOf("ann@zon.nl")).id).toBe(id)
    await from("new@zon.nl")
    expect((await companyOf("new@zon.nl")).id).toBe(id)
    expect(await rows("SELECT id FROM companies WHERE domain = 'zon.nl'")).toEqual([])
    expect((await act("/companies?create", { domain: "zon.nl", name: "" }, cookie)).body.code).toBe("COMPANY_EXISTS")
  })

  it("deletes it for good, but not the people; adding it again takes them back", async () => {
    const one = await from("a@gone.nl")
    const { id } = await companyOf("a@gone.nl")
    await act(`/companies/${id}?delete`, {}, cookie)
    await from("b@gone.nl")
    expect(await companyOf("b@gone.nl")).toBeUndefined()
    expect((await call(`/inbox/${one.conversation_id}`, { cookie })).status).toBe(200)
    await act("/companies?create", { domain: "gone.nl", name: "Back" }, member.cookie)
    for (const who of ["a@gone.nl", "b@gone.nl"]) expect((await companyOf(who)).name).toBe("Back")
  })
})

describe("an import", () => {
  // As the console writes it.
  const file = '\uFEFFName;Status;Customer Number;Locality;Email\r\n"Zon; Zee";Active;12;Goes;info@park.nl\r\nDuinhoeve;Active;13;Domburg;info@duinhoeve.nl\r\nJan;Active;14;Goes;jan@gmail.com\r\nOne;Active;15;Goes;web@agency.nl\r\nTwo;Active;16;Goes;web@agency.nl\r\n'

  it("adds and updates, keeps what a colleague typed, and changes nothing the second time", async () => {
    await from("web@agency.nl")
    expect((await upload(file)).body).toEqual({ created: 1, updated: 1, unchanged: 0, skipped: 3 })
    expect(await companyOf("ann@park.nl")).toMatchObject({ name: "Park Zon", city: "Zeist", customer_number: "12" })
    expect((await companyOf("web@agency.nl")).name).toBe("agency.nl")
    expect((await upload(file)).body).toEqual({ created: 0, updated: 0, unchanged: 2, skipped: 3 })
    expect((await upload(file.replace("Domburg", "Veere"))).body).toMatchObject({ updated: 1, unchanged: 1 })
    await from("lisa@duinhoeve.nl")
    expect(await companyOf("lisa@duinhoeve.nl")).toMatchObject({ name: "Duinhoeve", city: "Veere" })
    expect((await upload("a;b\n1;2")).body.code).toBe("IMPORT_COLUMNS")
  })

  it("takes more than D1 does at once", async () => {
    const many = ["name,website", ...Array.from({ length: 1000 }, (_, i) => `Company ${i},https://www.c${i}.nl/`)].join("\n")
    expect((await upload(many)).body).toMatchObject({ created: 1000 })
    expect(visible((await call("/companies?q=c999.nl", { cookie })).text)).toContain("Company 999")
  })
})

describe("removing a customer's data", () => {
  it("takes the company along when nobody else is in it", async () => {
    await from("jan@jansen-bv.nl")
    await from("kim@duinhoeve.nl")
    expect((await call("/api/erase/find", { method: "POST", json: { email: "jan@jansen-bv.nl" }, cookie })).body.company).toBe("jansen-bv.nl")
    for (const email of ["jan@jansen-bv.nl", "kim@duinhoeve.nl"]) expect((await call("/api/erase", { method: "POST", json: { email }, cookie })).status).toBe(200)
    expect(await rows("SELECT domain FROM companies WHERE domain IN ('jansen-bv.nl', 'duinhoeve.nl')")).toEqual([{ domain: "duinhoeve.nl" }])
    expect(await rows("SELECT * FROM company_domains WHERE domain = 'jansen-bv.nl'")).toEqual([])
  })
})
