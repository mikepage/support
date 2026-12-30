import { describe, expect, it } from "vitest"
import { HTTPException } from "hono/http-exception"
import { defineAccess, type GuardContext, type RoleContext } from "../lib/roles.ts"

const access = defineAccess({ task: ["list", "read", "create", "update", "delete", "export"] })

describe("roles", () => {
  const matrix = {
    owner: ["list", "read", "create", "update", "delete", "export"],
    admin: ["list", "read", "create", "update", "delete", "export"],
    member: ["list", "read", "create", "update", "export"],
    viewer: ["list", "read", "export"],
  } as const
  const actions = ["list", "read", "create", "update", "delete", "export"] as const

  for (const [role, allowed] of Object.entries(matrix)) {
    it(`gives ${role} ${allowed.join(", ")}`, () => {
      for (const action of actions) expect(access.can(role, { task: [action] }), action).toBe((allowed as readonly string[]).includes(action))
    })
  }

  it("needs every action asked for", () => {
    expect(access.can("member", { task: ["read", "update"] })).toBe(true)
    expect(access.can("member", { task: ["read", "delete"] })).toBe(false)
  })

  it("allows when any of comma-separated roles does", () => {
    expect(access.can("viewer,admin", { task: ["delete"] })).toBe(true)
    expect(access.can("viewer, member", { task: ["update"] })).toBe(true)
    expect(access.can("viewer,member", { task: ["delete"] })).toBe(false)
  })

  it("allows nothing to unknown or missing roles", () => {
    expect(access.can("stranger", { task: ["read"] })).toBe(false)
    expect(access.can("", { task: ["read"] })).toBe(false)
    expect(access.can(null, { task: ["read"] })).toBe(false)
  })

  it("lets owners and admins manage users, through Better Auth's admin statements", () => {
    expect(access.can("owner", { user: ["create", "set-role", "ban"] })).toBe(true)
    expect(access.can("admin", { user: ["create"] })).toBe(true)
    expect(access.can("admin", { user: ["impersonate-admins"] })).toBe(false)
    expect(access.can("member", { user: ["list"] })).toBe(false)
    expect(access.can("viewer", { user: ["list"] })).toBe(false)
  })

  it("takes custom roles", () => {
    const custom = defineAccess(
      { page: ["list", "read", "create", "update", "delete"] },
      { roles: { manager: { actions: "all", users: { user: ["list", "create"] } }, editor: { actions: { except: ["delete"] } }, reader: { actions: { only: ["list", "read"] }, readOnly: true } } },
    )
    expect(custom.roleNames).toEqual(["manager", "editor", "reader"])
    expect(custom.can("manager", { user: ["create"] })).toBe(true)
    expect(custom.can("manager", { user: ["ban"] })).toBe(false)
    expect(custom.can("editor", { page: ["update"] })).toBe(true)
    expect(custom.can("editor", { page: ["delete"] })).toBe(false)
    expect(custom.isReadOnly("reader")).toBe(true)
    expect(custom.isReadOnly("reader,editor")).toBe(false)
  })
})

// The user table: id → role.
const users: Record<string, string | null> = { u1: "member", u2: "viewer", u3: "owner", u4: null }
const db = {
  prepare: () => ({
    bind: (userId: string) => ({
      first: async () => (userId in users ? { role: users[userId] } : null),
    }),
  }),
}
const ctx = (userId: string | null): RoleContext => ({ var: { user: userId ? { id: userId } : null }, env: { DB: db } })
const failure = async (promise: Promise<unknown>) => {
  const error = await promise.then(
    () => null,
    (e: unknown) => e,
  )
  expect(error).toBeInstanceOf(HTTPException)
  const res = (error as HTTPException).getResponse()
  return { status: res.status, body: await res.json() }
}

describe("requireRole", () => {
  it("returns the user and their role", async () => {
    expect(await access.requireRole(ctx("u1"), { task: ["update"] })).toEqual({ userId: "u1", role: "member" })
  })

  it("is 401 without a session", async () => {
    expect(await failure(access.requireRole(ctx(null), { task: ["list"] }))).toEqual({ status: 401, body: { error: "Unauthorized", code: "UNAUTHORIZED" } })
  })

  it("is 403 for a role without the permission", async () => {
    expect((await failure(access.requireRole(ctx("u1"), { task: ["delete"] }))).status).toBe(403)
    expect((await failure(access.requireRole(ctx("u2"), { task: ["create"] }))).status).toBe(403)
  })

  it("is 403 for a user without a role", async () => {
    expect(await failure(access.requireRole(ctx("u4"), { task: ["list"] }))).toEqual({ status: 403, body: { error: "Forbidden", code: "FORBIDDEN" } })
    expect((await failure(access.requireRole(ctx("gone"), { task: ["list"] }))).status).toBe(403)
  })

  it("reads the role through readRole when given", async () => {
    const own = defineAccess({ task: ["list"] }, { readRole: async () => "viewer" })
    expect(await own.requireRole(ctx("anyone"), { task: ["list"] })).toEqual({ userId: "anyone", role: "viewer" })
  })
})

describe("refuseViewerWrites", () => {
  const guard = access.refuseViewerWrites({ except: ["/api/me/"] })
  const request = (userId: string | null, method: string, path: string): GuardContext => ({ ...ctx(userId), req: { method, path } })
  const passes = async (c: GuardContext) => {
    let called = false
    await guard(c, async () => {
      called = true
    })
    return called
  }

  it("refuses a viewer's write", async () => {
    expect(await failure(passes(request("u2", "POST", "/api/tasks")))).toEqual({
      status: 403,
      body: { error: "As a viewer you can look at everything but not change it", code: "VIEWER_READ_ONLY" },
    })
  })

  it("lets a viewer read, and write under except and /api/auth/", async () => {
    expect(await passes(request("u2", "GET", "/api/tasks"))).toBe(true)
    expect(await passes(request("u2", "PATCH", "/api/me/profile"))).toBe(true)
    expect(await passes(request("u2", "POST", "/api/auth/sign-out"))).toBe(true)
  })

  it("lets members and signed-out requests through", async () => {
    expect(await passes(request("u1", "POST", "/api/tasks"))).toBe(true)
    expect(await passes(request(null, "POST", "/api/tasks"))).toBe(true)
  })
})
