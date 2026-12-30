// The server-rendered pages: sign-in redirects, roles in loaders and
// actions, translations, and no ids in what they render.
import { describe, expect, it } from "vitest"
import { i18n } from "../src/messages.ts"
import { addUser, call, owner, rows, visible } from "./harness.ts"

const uuid = /[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/g
const nl = { "accept-language": "nl-NL,nl;q=0.9,en;q=0.5" }

describe("pages", () => {
  it("send anonymous visitors to sign-in and back, and close sign-up after the first user", async () => {
    expect((await call("/")).headers.get("location")).toBe("/sign-in")
    expect((await call("/inbox?q=milk")).headers.get("location")).toBe("/sign-in?next=%2Finbox%3Fq%3Dmilk")
    expect(visible((await call("/sign-in")).text)).toContain("No account yet?")
    expect((await call("/sign-up")).status).toBe(200)

    await owner()
    expect(visible((await call("/sign-in")).text)).not.toContain("No account yet?")
    expect((await call("/sign-up")).headers.get("location")).toBe("/sign-in")
  })

  it("render without ids, answer 404 for a missing conversation, and let only owners and admins manage users", async () => {
    const ann = await owner()
    await call("/mailboxes?create", { method: "POST", json: { address: "support@example.com", name: "Support" }, cookie: ann.cookie })
    await call("/inbox/new?compose", { method: "POST", json: { mailboxId: (await rows("SELECT id FROM mailboxes"))[0].id, to: "Paige@customer.example", subject: "Welcome", text: "Hello Paige" }, cookie: ann.cookie })
    const [{ id }] = await rows("SELECT id FROM conversations")
    for (const [path, expected] of [["/inbox", "Welcome"], [`/inbox/${id}`, "Hello Paige"], ["/inbox/new", "New mail"], ["/mailboxes", "support@example.com"], ["/replies", "No saved replies yet"], ["/reports", "Time to first answer"], ["/import", "Intercom"], ["/settings", "owner@example.com"]] as const) {
      const page = await call(path, { cookie: ann.cookie })
      expect(page.status, path).toBe(200)
      expect(visible(page.text), path).toContain(expected)
      expect(visible(page.text).match(uuid), path).toBeNull()
    }
    expect((await call("/inbox/no-such-one", { cookie: ann.cookie })).status).toBe(404)
    const viewer = await addUser("pages-viewer@example.com", "viewer")
    expect((await call("/inbox/new", { cookie: viewer.cookie })).status).toBe(403)
    const settings = (await call("/settings", { cookie: viewer.cookie })).text
    expect(visible(settings)).not.toContain("Add user")
    expect(settings).not.toContain(viewer.id)
  })

  it("ask for a password from the link, and say when the link is bad", async () => {
    expect(visible((await call("/reset-password?token=abc")).text)).toContain("Set password")
    expect(visible((await call("/reset-password?error=INVALID_TOKEN")).text)).toContain("This link was used or has expired.")
  })
})

describe("translations", () => {
  it("are complete", () => {
    expect(i18n.missing()).toEqual({ nl: [] })
  })

  it("follow the browser's language unless the user menu's cookie says otherwise", async () => {
    const dutch = await call("/sign-in", { headers: nl })
    expect(dutch.text).toMatch(/<html[^>]* lang="nl"/)
    expect(visible(dutch.text)).toContain("Wachtwoord")
    expect(visible((await call("/sign-in", { headers: { ...nl, cookie: "locale=en" } })).text)).toContain("Password")

    const ann = await owner()
    const inbox = visible((await call("/inbox", { headers: nl, cookie: ann.cookie })).text)
    expect(inbox).toContain("Niet toegewezen")
  })
})
