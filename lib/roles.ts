// App roles and the role check, on Better Auth's admin plugin access
// control. One app, one set of users: a user's role is the `user.role`
// column the admin plugin keeps. The app's own resources are in
// lib/access.ts. Safe to import in the browser.
//
//   export const access = defineAccess({ task: ["list", "read", "create", "update", "delete"] })
//   access.can("member", { task: ["delete"] }) // false
//   const u = await access.requireRole(c, { task: ["list"] }) // in a route
//
// Four roles by default: owner and admin may do everything with the app's
// resources and manage users, member all but delete (and manage), viewer
// only list and read (and export). `defineAccess(resources, { roles })`
// names others. Better Auth's own statements (user, session) follow each
// role's `users` preset.

import { createAccessControl, type AccessControl } from "better-auth/plugins/access"
import { adminAc, defaultStatements } from "better-auth/plugins/admin/access"
import { accessError, errorCodes } from "./errors.ts"

export { accessError, errorCodes, formatError, notFound, type ErrorBody, type ErrorCode } from "./errors.ts"

export type Resources = Record<string, readonly string[]>
export type RoleName = "owner" | "admin" | "member" | "viewer"
export const ROLES: readonly RoleName[] = ["owner", "admin", "member", "viewer"]

/** Actions asked for per resource, as Better Auth's `authorize` takes them: `{ task: ["update"] }`. */
export type Permission<S extends Resources> = { [K in keyof S]?: S[K][number][] }

/** Better Auth's admin plugin statements (user, session): its admin role's, none, or explicit. */
export type UsersPreset = "admin" | "none" | Resources

/** What a role may do. */
export interface RoleSpec {
  /** Actions on every app resource: all, all but some, or only some. Default none. */
  actions?: "all" | { except: readonly string[] } | { only: readonly string[] }
  /** Per-resource grants, in place of `actions` for the resources named. */
  resources?: Resources
  /** Managing users and their sessions through Better Auth's admin plugin. Default "none". */
  users?: UsersPreset
  /** Read-only: refuseViewerWrites refuses its non-GET requests. */
  readOnly?: boolean
}

export const DEFAULT_ROLES = {
  owner: { actions: "all", users: "admin" },
  admin: { actions: "all", users: "admin" },
  member: { actions: { except: ["delete", "manage"] } },
  viewer: { actions: { only: ["list", "read", "export"] }, readOnly: true },
} as const satisfies Record<RoleName, RoleSpec>

/** The signed-in user and their role, checked. */
export interface Caller {
  userId: string
  role: string
}

/**
 * What the checks read from a request: Void's auth middleware sets
 * `c.var.user`, and the role comes from the `DB` binding. Any Hono context
 * fits.
 */
export interface RoleContext {
  var: object
  env: unknown
}

/** The context middleware gets; Void's `defineMiddleware` and Hono's `app.use` both fit. */
export interface GuardContext extends RoleContext {
  req: { method: string; path: string }
}

interface D1 {
  prepare(query: string): { bind(...values: unknown[]): { first<T>(): Promise<T | null> } }
}

export interface AccessOptions<O extends Record<string, RoleSpec>> {
  /** The roles, by name. Default owner, admin, member and viewer (DEFAULT_ROLES). */
  roles?: O
  /**
   * The user's role, null for none. By default the `user` table's `role`
   * column through the `DB` binding, read on every check so a changed role
   * counts at once; pass your own for another database.
   */
  readRole?: (c: RoleContext, userId: string) => Promise<string | null | undefined>
}

const readRoleFromD1 = async (c: RoleContext, userId: string) =>
  (await (c.env as { DB: D1 }).DB.prepare("SELECT role FROM user WHERE id = ? LIMIT 1").bind(userId).first<{ role: string | null }>())?.role

const presets = { admin: adminAc.statements, none: {} } as Record<string, Resources>

// A user can hold several roles, stored comma-separated by Better Auth.
const split = (role: string | null | undefined) =>
  (role ?? "")
    .split(",")
    .map((r) => r.trim())
    .filter(Boolean)

type Vars = { user?: { id: string } | null }

export const defineAccess = <const R extends Resources, const O extends Record<string, RoleSpec> = typeof DEFAULT_ROLES>(resources: R, options: AccessOptions<O> = {}) => {
  // An app resource named like one of Better Auth's replaces it.
  const statement = { ...defaultStatements, ...resources } as Omit<typeof defaultStatements, keyof R> & R
  // Annotated, so the published .d.ts refers to Better Auth's AccessControl
  // instead of spelling it out: admin({ ac }) only accepts the former.
  const ac: AccessControl<typeof statement> = createAccessControl(statement)
  const specs = (options.roles ?? DEFAULT_ROLES) as Record<string, RoleSpec>
  // The app's own resources; Better Auth's (even when the app adds actions to one) follow `users`.
  const appResources = Object.entries(resources as Resources).filter(([name]) => !(name in defaultStatements))

  const grants = (spec: RoleSpec): Resources => {
    const rule = spec.actions
    const keep = (action: string) =>
      rule === "all" ? true : rule && "except" in rule ? !rule.except.includes(action) : rule && "only" in rule ? rule.only.includes(action) : false
    const preset = typeof spec.users === "object" ? spec.users : presets[spec.users ?? "none"]!
    return { ...preset, ...Object.fromEntries(appResources.map(([name, actions]) => [name, actions.filter(keep)])), ...spec.resources }
  }

  const newRole = (spec: RoleSpec) => ac.newRole(grants(spec) as never)
  const roles = Object.fromEntries(Object.entries(specs).map(([name, spec]) => [name, newRole(spec)])) as { [K in keyof O]: ReturnType<typeof newRole> }
  const roleNames = Object.keys(specs) as (keyof O & string)[]
  const readOnlyRoles = roleNames.filter((name) => specs[name]!.readOnly)
  const readRole = options.readRole ?? readRoleFromD1

  /** Whether a role allows every action asked for. Unknown roles may do nothing. */
  const can = (role: string | null | undefined, permission: Permission<typeof statement>): boolean =>
    split(role).some((name) => (roles as Record<string, ReturnType<typeof newRole>>)[name]?.authorize(permission as never).success === true)

  /** Whether every role held is read-only (a viewer). */
  const isReadOnly = (role: string | null | undefined) => {
    const names = split(role)
    return names.length > 0 && names.every((name) => readOnlyRoles.includes(name))
  }

  /**
   * The signed-in user and their role, allowed `permission`. 401 when signed
   * out; 403 without a role or the permission.
   */
  const requireRole = async (c: RoleContext, permission: Permission<typeof statement>): Promise<Caller> => {
    const user = (c.var as Vars).user
    if (!user) throw accessError(401, "Unauthorized", errorCodes.unauthorized)
    const role = await readRole(c, user.id)
    if (!role || !can(role, permission)) throw accessError(403, "Forbidden", errorCodes.forbidden)
    return { userId: user.id, role }
  }

  /**
   * Middleware: 403 VIEWER_READ_ONLY for a write (not GET, HEAD or OPTIONS)
   * from a user whose roles are all read-only. Paths under `except` (and
   * Better Auth's /api/auth/) pass, for what is the user's own business:
   * their profile. Signed out passes too; the route's requireRole answers it.
   */
  const refuseViewerWrites = (opts: { except?: readonly string[] } = {}) => {
    const except = ["/api/auth/", ...(opts.except ?? [])]
    return async (c: GuardContext, next: () => Promise<void>): Promise<void> => {
      if (["GET", "HEAD", "OPTIONS"].includes(c.req.method) || except.some((prefix) => c.req.path.startsWith(prefix))) return next()
      const user = (c.var as Vars).user
      if (!user) return next()
      if (isReadOnly(await readRole(c, user.id))) throw accessError(403, "As a viewer you can look at everything but not change it", errorCodes.viewerReadOnly)
      return next()
    }
  }

  return { statement, ac, roles, roleNames, readOnlyRoles, resources, can, isReadOnly, requireRole, refuseViewerWrites }
}

export type Access = ReturnType<typeof defineAccess>
