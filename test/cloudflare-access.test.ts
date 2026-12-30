// Behind Cloudflare Access (lib/cloudflare-access.ts), as deployed: Access's
// token is the sign-in, only people an owner or admin added get in, there are
// no passwords, and nothing answers without a token. Access is on in this
// file's Worker (test/access-token.ts fakes the team); the other test files
// run without it, as local dev does.
import { beforeAll, describe, expect, it } from "vitest"
import { as, AUD, ISSUER, strangers, token, withToken } from "./access-token.ts"
import { call, mergeCookies, password, rows, vars, visible } from "./harness.ts"
import { deliver, mail } from "./mails.ts"

Object.assign(vars, { CF_ACCESS_TEAM_DOMAIN: ISSUER, CF_ACCESS_AUD: AUD })

/** As a browser: the token, and the session cookie its first page set. */
const browser = async (email: string) => {
  const token = await as(email)
  return { ...token, cookie: mergeCookies("", await call("/settings", token)) }
}
type By = Awaited<ReturnType<typeof as>> & { cookie?: string }
const me = async (email: string) => (await call("/api/me", await as(email))).body.user
const userOf = async (email: string) => (await rows<{ id: string; name: string; role: string }>("SELECT id, name, role FROM user WHERE email = ?", email))[0]
const settings = (by: By, action: string, json: unknown) => call(`/settings?${action}`, { method: "POST", json, ...by })
const add = async (email: string, role: string) => expect((await settings(await browser("ann@example.com"), "add", { name: email.split("@")[0], email, role })).status).toBe(303)

// The first person in is the owner.
beforeAll(async () => {
  expect(await me("ann@example.com")).toMatchObject({ email: "ann@example.com", role: "owner" })
})

const now = Math.floor(Date.now() / 1000)
const bad = {
  "other application": await token("ann@example.com", { aud: ["other-app"] }),
  "other team": await token("ann@example.com", { iss: "https://other.cloudflareaccess.com" }),
  expired: await token("ann@example.com", { iat: now - 7200, nbf: now - 7200, exp: now - 3600 }),
  "other key": await token("ann@example.com", {}, strangers.privateKey),
  "a service token, without an email": await token("ann@example.com", { email: undefined }),
  garbage: "not-a-token",
}

describe("behind Cloudflare Access", () => {
  it("signs in with a valid token, also straight from a sign-in page", async () => {
    const ann = await as("ann@example.com")
    expect((await call("/inbox", ann)).status).toBe(200)
    expect((await call("/sign-in", ann)).headers.get("location")).toBe("/inbox")
    expect((await call("/inbox", ann)).text).toContain("/cdn-cgi/access/logout")
  })

  it("answers nothing with a missing or invalid token, a session cookie included", async () => {
    for (const path of ["/", "/inbox", "/settings", "/sign-in", "/sign-up", "/reset-password", "/api/me", "/api/attachments/x"]) {
      // A cookie of its own per try: a bad token also ends the session.
      for (const [why, jwt] of Object.entries(bad)) {
        expect((await call(path, withToken(jwt))).status, `${path}, ${why}`).toBe(401)
        const { cookie } = await browser("ann@example.com")
        expect(cookie).toContain("session_token=")
        expect((await call(path, { ...withToken(jwt), cookie })).status, `${path}, ${why}, with a session`).toBe(401)
      }
      const { cookie } = await browser("ann@example.com")
      expect((await call(path)).status, path).toBe(401)
      expect((await call(path, { cookie })).status, `${path}, with a session`).toBe(401)
    }
    expect((await call("/api/me")).body.code).toBe("ACCESS_REQUIRED")
    // The unsigned header and cookie Access also sends don't count.
    expect((await call("/api/me", { headers: { "cf-access-authenticated-user-email": "ann@example.com" }, cookie: `CF_Authorization=${await token("ann@example.com")}` })).status).toBe(401)

    const { cookie } = await browser("ann@example.com")
    expect((await settings({ headers: {} as never, cookie }, "add", { name: "X", email: "x@example.com", role: "owner" })).status).toBe(401)
    expect(await userOf("x@example.com")).toBeUndefined()
  })

  it("still takes mail, and opens no address without a token", async () => {
    const ann = await browser("ann@example.com")
    expect((await call("/mailboxes?create", { method: "POST", json: { address: "support@example.com", name: "Support" }, ...ann })).status).toBe(303)
    expect(await deliver(mail(), { to: "support@example.com" })).toEqual(["stored"])
    for (const path of ["/api/uploads", "/api/widget", "/api/widget/chat", "/api/assistant/x", "/api/auth/sign-up/email", "/settings?add", "/rules?create"])
      expect((await call(path, { method: "POST", json: {} })).status, path).toBe(401)
  })

  it("lets only people who were added in, and creates no account for anyone else", async () => {
    const eve = await as("eve@example.com")
    for (const path of ["/", "/inbox", "/api/me", "/api/auth/get-session"]) {
      const res = await call(path, eve)
      expect(res.status, path).toBe(401)
      expect(res.headers.getSetCookie().filter((c) => /session_token=[^;]/.test(c)), path).toEqual([])
    }
    expect(await userOf("eve@example.com")).toBeUndefined()

    await add("eve@example.com", "member")
    expect(await me("eve@example.com")).toMatchObject({ id: (await userOf("eve@example.com"))!.id, role: "member" })
    // Access may write the address in capitals.
    expect(await me("Eve@Example.com")).toMatchObject({ role: "member" })
  })

  it("has no password or admin endpoints", async () => {
    const ann = await browser("ann@example.com")
    await add("bob@example.com", "member")
    const { id: userId } = (await userOf("bob@example.com"))!
    for (const [path, json] of [
      ["sign-up/email", { email: "x@example.com", password, name: "X" }],
      ["sign-in/email", { email: "ann@example.com", password }],
      ["request-password-reset", { email: "ann@example.com" }],
      ["admin/create-user", { email: "x@example.com", name: "X", role: "owner", password }],
      ["admin/set-role", { userId, role: "viewer" }],
      ["admin/remove-user", { userId }],
    ] as const)
      expect((await call(`/api/auth/${path}`, { method: "POST", json, ...ann })).status, path).toBe(404)
    expect(await userOf("bob@example.com")).toMatchObject({ id: userId, role: "member" })
    expect(await userOf("x@example.com")).toBeUndefined()
  })

  it("lets the owner add, change and remove users, without passwords", async () => {
    const ann = await browser("ann@example.com")
    // Without the session cookie Better Auth refuses.
    expect((await settings(await as("ann@example.com"), "add", { name: "No", email: "no@example.com", role: "owner" })).status).toBe(401)
    expect(await userOf("no@example.com")).toBeUndefined()

    await add("cas@example.com", "admin")
    const { id } = (await userOf("cas@example.com"))!
    expect((await settings(ann, "update", { id, name: "Cas B", email: "cas@example.com", role: "viewer", password })).status).toBe(303)
    expect(await me("cas@example.com")).toMatchObject({ id, name: "Cas B", role: "viewer" })
    expect(await rows("SELECT id FROM account WHERE password IS NOT NULL")).toEqual([])

    expect((await settings(ann, "remove", { id })).status).toBe(303)
    // Removed is out: the same token doesn't make a new account.
    expect((await call("/api/me", await as("cas@example.com"))).status).toBe(401)
    expect(await userOf("cas@example.com")).toBeUndefined()
  })

  it("refuses a member who tries the same, and a request from another site", async () => {
    await add("dee@example.com", "member")
    const dee = await browser("dee@example.com")
    const { id } = (await userOf("dee@example.com"))!
    const x = { name: "X", email: "x@example.com", role: "owner" }
    expect((await settings(dee, "add", x)).status).toBe(403)
    expect((await settings(dee, "update", { id, name: "Dee", email: "dee@example.com", role: "owner" })).status).toBe(403)
    expect((await settings(dee, "remove", { id })).status).toBe(403)
    expect((await userOf("dee@example.com"))!.role).toBe("member")

    const ann = await browser("ann@example.com")
    expect((await settings({ ...ann, headers: { ...ann.headers, origin: "https://other.example" } as never }, "add", x)).status).toBe(401)
    expect(await userOf("x@example.com")).toBeUndefined()
  })

  it("refuses a banned user", async () => {
    await add("gus@example.com", "member")
    expect((await call("/inbox", await as("gus@example.com"))).status).toBe(200)
    await rows("UPDATE user SET banned = 1 WHERE email = 'gus@example.com'")
    expect((await call("/inbox", await as("gus@example.com"))).status).toBeGreaterThanOrEqual(400)
  })

  it("says nothing about passwords in Settings", async () => {
    const text = visible((await call("/settings", await browser("ann@example.com"))).text)
    expect(text).toContain("ann@example.com")
    expect(text).not.toMatch(/password/i)
  })
})
