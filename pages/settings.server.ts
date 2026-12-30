import { defineHandler, type InferProps } from "void"
import { getAuth } from "void/auth"
import { db, sql } from "void/db"
import { access } from "../lib/access.ts"
import { viaAccess } from "../lib/cloudflare-access.ts"
import { listErasures } from "../lib/erase.ts"
import { notFound } from "../lib/errors.ts"
import { seeOther } from "../lib/pages.ts"
import { IdInput, UserAdd, UserUpdate } from "../lib/schemas.ts"
import { refused } from "../lib/users.ts"

export type Props = InferProps<typeof loader>

// The app's users and their roles; owners and admins manage them.
export const loader = defineHandler(async (c) => {
  const m = await access.requireRole(c, { conversation: ["list"] })
  // Better Auth's tables aren't in db/schema.ts (Void generates them).
  const users = await db.all<{ id: string; name: string; email: string; role: string | null }>(sql`SELECT id, name, email, role FROM user ORDER BY "createdAt"`)
  const canManage = access.can(m.role, { user: ["create", "update", "set-password", "set-role", "delete"] })
  return {
    // A user's id is Better Auth's handle for changing them; the page never
    // shows it, and only those who may change users get it.
    users: users.map((u) => ({ key: u.email, id: canManage && u.id !== m.userId ? u.id : null, name: u.name, email: u.email, role: u.role ?? "", isMe: u.id === m.userId })),
    canManage,
    /** Null: may not remove a customer's data. */
    erasures: access.can(m.role, { customer: ["delete"] }) ? await listErasures(m) : null,
    /** Without Cloudflare Access, people sign in with a password. */
    passwords: !viaAccess(),
  }
})

// Through Better Auth's server API rather than its /api/auth endpoints: behind
// Cloudflare Access those answer 404. Better Auth checks the caller's role
// again, from the request's session cookie (a browser has one from its first
// page; a request without it gets a 401).
export const actions = {
  /** Without Access, they get a link to set their password (lib/users.ts). */
  add: defineHandler.withValidator({ body: UserAdd })(async (c, { body }) => {
    await access.requireRole(c, { user: ["create", "set-role"] })
    const { api } = getAuth(c)
    const headers = c.req.raw.headers
    await api.createUser({ body, headers }).catch(refused)
    if (!viaAccess()) await api.requestPasswordReset({ body: { email: body.email, redirectTo: "/reset-password" }, headers }).catch(refused)
    return seeOther("/settings")
  }),

  /** Only what changed goes to Better Auth. */
  update: defineHandler.withValidator({ body: UserUpdate })(async (c, { body: { id: userId, name, email, role, password } }) => {
    await access.requireRole(c, { user: ["update", "set-password", "set-role"] })
    const { api } = getAuth(c)
    const headers = c.req.raw.headers
    const before = await db.get<{ name: string; email: string; role: string | null } | undefined>(sql`SELECT name, email, role FROM user WHERE id = ${userId}`)
    if (!before) throw notFound()
    const data = { ...(name !== before.name ? { name } : {}), ...(email !== before.email ? { email } : {}) }
    if (Object.keys(data).length) await api.adminUpdateUser({ body: { userId, data }, headers }).catch(refused)
    if (password && !viaAccess()) await api.setUserPassword({ body: { userId, newPassword: password }, headers }).catch(refused)
    if (role !== before.role) await api.setRole({ body: { userId, role }, headers }).catch(refused)
    return seeOther("/settings")
  }),

  remove: defineHandler.withValidator({ body: IdInput })(async (c, { body }) => {
    await access.requireRole(c, { user: ["delete"] })
    await getAuth(c).api.removeUser({ body: { userId: body.id }, headers: c.req.raw.headers }).catch(refused)
    return seeOther("/settings")
  }),
}
