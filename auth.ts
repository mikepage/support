// Auth is Void's: Better Auth, serving /api/auth/*, with tables Void
// generates (`void db generate`). Email + password, and the admin plugin
// with the roles from lib/access.ts on `user.role`. Who gets in:
// lib/users.ts. Behind Cloudflare Access (CF_ACCESS_TEAM_DOMAIN or
// CF_ACCESS_AUD set), Access's token is the sign-in, and of /api/auth/* only
// get-session and sign-out answer.
import { admin } from "better-auth/plugins"
import { defineAuth } from "void/auth"
import { cloudflareAccess } from "void/auth/cloudflare-access"
import { access } from "./lib/access.ts"
import { closeSignUp, firstUserIsOwner, sendPasswordLink } from "./lib/users.ts"

const text = (value: unknown) => (typeof value === "string" ? value : "")

/**
 * Behind Cloudflare Access (either value set), Access's token becomes the
 * session of an invited user (lib/users.ts). With only one of the two set,
 * nobody gets in. `env` is defineAuth's: Void also runs this file at build
 * time, where void/env throws.
 */
const viaCloudflare = (env: Record<string, unknown>) => {
  const teamDomain = text(env["CF_ACCESS_TEAM_DOMAIN"])
  const audience = text(env["CF_ACCESS_AUD"])
  return teamDomain || audience ? [cloudflareAccess({ teamDomain, audience })] : []
}

export default defineAuth(({ defaults, env }) => ({
  ...defaults,
  advanced: { ipAddress: { ipAddressHeaders: ["cf-connecting-ip"] }, database: { generateId: () => crypto.randomUUID() } },
  session: { cookieCache: { enabled: true, maxAge: 5 * 60 } },
  emailAndPassword: { enabled: true, minPasswordLength: 10, sendResetPassword: sendPasswordLink },
  plugins: [
    admin({ ac: access.ac, roles: access.roles, defaultRole: "member", adminRoles: ["owner", "admin"] }),
    ...viaCloudflare(env as unknown as Record<string, unknown>),
  ],
  hooks: { before: closeSignUp },
  databaseHooks: { user: { create: { before: firstUserIsOwner } } },
}))
