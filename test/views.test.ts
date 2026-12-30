// Shared views on the inbox, on the built Worker.
import { beforeAll, describe, expect, it } from "vitest"
import { addUser, call, owner, rows, visible } from "./harness.ts"
import { act, deliver, last, mail } from "./mails.ts"

let cookie: string
let sam: { id: string; cookie: string }
let viewer: { cookie: string }
const id: Record<string, string> = {}
const empty = { name: "", mailboxes: [], tags: "", withoutTags: "", assignees: [], hours: null }
const received = async (subject: string, to = "support@in.example.com") => {
  await deliver(mail({ subject }), { to })
  id[subject] = (await last()).conversation_id
  return id[subject]
}
const make = async (change: object) => {
  expect((await act("/views?create", { ...empty, ...change }, cookie)).status).toBe(303)
  return (await rows("SELECT id FROM saved_views ORDER BY position DESC LIMIT 1"))[0].id as string
}
const subjects = ["Invoice", "Heating", "Other box"]
const shown = async (saved: string, more = "") => {
  const text = visible((await call(`/inbox?saved=${saved}${more}`, { cookie })).text)
  return subjects.filter((s) => text.includes(s))
}

beforeAll(async () => {
  cookie = (await owner()).cookie
  sam = await addUser("sam@example.com", "member")
  viewer = await addUser("vic@example.com", "viewer")
  await act("/mailboxes?create", { address: "support@example.com", inboundAddress: "support@in.example.com", name: "Support" }, cookie)
  await act("/mailboxes?create", { address: "sales@example.com", inboundAddress: "", name: "Sales" }, cookie)
  await received("Invoice")
  await received("Heating")
  await received("Other box", "sales@example.com")
  await act(`/inbox/${id["Invoice"]}?tag`, { tag: "Billing" }, cookie)
  await act(`/inbox/${id["Heating"]}?assign`, { assigneeId: sam.id }, cookie)
})

describe("a view", () => {
  it("splits the inbox by tag, mailbox and who has it; the inbox keeps everything", async () => {
    expect(await shown(await make({ name: "Billing", tags: "billing, Finance" }))).toEqual(["Invoice"])
    expect(await shown(await make({ name: "Rest", withoutTags: "Billing" }))).toEqual(["Heating", "Other box"])
    const sales = (await rows("SELECT id FROM mailboxes WHERE name = 'Sales'"))[0].id
    expect(await shown(await make({ name: "Sales team", mailboxes: [sales] }))).toEqual(["Other box"])
    expect(await shown(await make({ name: "Sam", assignees: [sam.id] }))).toEqual(["Heating"])
    expect(await shown(await make({ name: "Sam or nobody", assignees: [sam.id, "nobody"], mailboxes: [sales] }))).toEqual(["Other box"])
    expect(await shown("gone")).toEqual(subjects)
  })

  it("works together with the tabs and counts what is open in it", async () => {
    const view = await make({ name: "Counted", withoutTags: "Billing" })
    expect(await shown(view, "&view=unassigned")).toEqual(["Other box"])
    expect(visible((await call(`/inbox?saved=${view}`, { cookie })).text)).toMatch(/Counted\s*2/)
  })

  it("shows mail that waits longer than its hours, from the start on for 24", async () => {
    const [first] = await rows("SELECT * FROM saved_views WHERE hours = 24")
    const age = (hours: number) => rows("UPDATE messages SET created_at = ? WHERE conversation_id = ?", Date.now() - hours * 3_600_000, id["Heating"]!)
    expect(await shown(first.id)).toEqual([])
    await age(30)
    expect(await shown(first.id)).toEqual(["Heating"])
    expect(visible((await call(`/inbox?saved=${first.id}`, { cookie })).text)).toContain("Unanswered for 24 hours")
    expect(await shown(await make({ hours: 48 }))).toEqual([])
    await act(`/inbox/${id["Heating"]}?note`, { text: "Looking" }, cookie)
    expect(await shown(first.id)).toEqual(["Heating"])
    await act(`/inbox/${id["Heating"]}?reply`, { text: "Fixed" }, cookie)
    expect(await shown(first.id)).toEqual([])
  })
})

describe("making views", () => {
  it("needs a name and a filter, and is for owners and admins", async () => {
    for (const wrong of [{ tags: "Billing" }, { name: "Everything" }, { hours: 0 }, { name: "Long", tags: "x".repeat(41) }]) expect((await act("/views?create", { ...empty, ...wrong }, cookie)).status).not.toBe(303)
    const before = await rows("SELECT id FROM saved_views")
    for (const who of [sam, viewer]) {
      expect((await call("/views", { cookie: who.cookie })).status).toBe(200)
      expect((await act("/views?create", { ...empty, name: "Mine", hours: 1 }, who.cookie)).status).toBe(403)
      for (const does of ["delete", "raise"]) expect((await act(`/views?${does}`, { id: before[0].id }, who.cookie)).status).toBe(403)
      expect((await act("/views?update", { ...empty, id: before[0].id, hours: 1 }, who.cookie)).status).toBe(403)
    }
    expect(await rows("SELECT id FROM saved_views")).toEqual(before)
  })

  it("can be changed, moved up and deleted", async () => {
    const view = await make({ name: "Late", hours: 72 })
    const place = async () => (await rows("SELECT id FROM saved_views ORDER BY position")).findIndex((v) => v.id === view)
    const at = await place()
    await act("/views?raise", { id: view }, cookie)
    expect(await place()).toBe(at - 1)
    await act("/views?update", { ...empty, id: view, name: "Later", hours: 96 }, cookie)
    expect((await rows("SELECT name, hours FROM saved_views WHERE id = ?", view))[0]).toEqual({ name: "Later", hours: 96 })
    await act("/views?delete", { id: view }, cookie)
    expect(await place()).toBe(-1)
    expect((await rows("SELECT count(*) AS n FROM conversations"))[0].n).toBe(3)
  })
})
