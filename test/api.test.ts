// Sign-up and users on the built Worker. The role check itself: test/roles.test.ts.
import { describe, expect, it, vi } from "vitest"
import { fake } from "./fake.ts"
import { addUser, call, owner, password, rows, signIn } from "./harness.ts"

describe("the API", () => {
  it("makes the first user the owner and closes sign-up after", async () => {
    const ann = await owner()
    expect((await call("/api/me", { cookie: ann.cookie })).body.user).toMatchObject({ email: "owner@example.com", role: "owner" })
    const late = await call("/api/auth/sign-up/email", { method: "POST", json: { email: "late@example.com", password, name: "late" } })
    expect(late.status).toBe(403)
    expect(late.body.code).toBe("SIGN_UP_CLOSED")
  })

  it("lets owners and admins add users and change roles, nobody else", async () => {
    const admin = await addUser("lea@example.com", "admin")
    const mem = await addUser("max@example.com", "member", admin)
    expect((await call("/replies?create", { method: "POST", json: { title: "x", body: "x" }, cookie: mem.cookie })).status).toBe(303)

    // A member can't add users or change roles, their own included.
    expect((await call("/api/auth/admin/create-user", { method: "POST", json: { email: "nia@example.com", name: "nia", role: "owner", password }, cookie: mem.cookie })).status).toBe(403)
    expect((await call("/api/auth/admin/set-role", { method: "POST", json: { userId: mem.id, role: "owner" }, cookie: mem.cookie })).status).toBe(403)

    // An admin makes them a viewer, which counts on the next request.
    expect((await call("/api/auth/admin/set-role", { method: "POST", json: { userId: mem.id, role: "viewer" }, cookie: admin.cookie })).status).toBe(200)
    expect((await call("/replies?create", { method: "POST", json: { title: "y", body: "y" }, cookie: mem.cookie })).body.code).toBe("VIEWER_READ_ONLY")
  })

  it("adds, changes and removes users from Settings, with a link to set a password", async () => {
    const { cookie } = await owner()
    const act = (action: string, json: unknown) => call(`/settings?${action}`, { method: "POST", json, cookie })
    const user = { name: "Pia", email: "pia@example.com", role: "member" }
    expect((await act("add", user)).status).toBe(303)
    await vi.waitFor(() => expect(fake.sent().at(-1)).toMatchObject({ to: "pia@example.com" }))
    expect((await act("add", user)).body.code).toBe("USER_ALREADY_EXISTS_USE_ANOTHER_EMAIL")

    const [{ id }] = await rows("SELECT id FROM user WHERE email = 'pia@example.com'")
    expect((await act("update", { id, name: "Pia P", email: "pia.p@example.com", role: "viewer", password })).status).toBe(303)
    const pia = await signIn("pia.p@example.com")
    expect((await call("/api/me", { cookie: pia.cookie })).body.user).toMatchObject({ id, name: "Pia P", role: "viewer" })
    expect((await call("/settings?remove", { method: "POST", json: { id }, cookie: pia.cookie })).status).toBe(403)

    expect((await act("remove", { id })).status).toBe(303)
    expect((await act("update", { id, ...user })).body.code).toBe("NOT_FOUND")
  })

  it("refuses anonymous requests", async () => {
    expect((await call("/api/me")).status).toBe(401)
    expect((await call("/replies?create", { method: "POST", json: { title: "x", body: "x" } })).status).toBe(401)
    expect((await call("/api/attachments/x")).body).toEqual({ error: "Unauthorized", code: "UNAUTHORIZED" })
  })
})
