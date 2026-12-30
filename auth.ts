// Auth is Void's: Better Auth, serving /api/auth/*, with tables Void
// generates (`void db generate`). Email + password, and the admin plugin
// with the roles from lib/access.ts on `user.role`. Who gets in:
// lib/users.ts.
import { admin } from "better-auth/plugins"
import { defineAuth } from "void/auth"
import { access } from "./lib/access.ts"
import { closeSignUp, firstUserIsOwner, sendPasswordLink } from "./lib/users.ts"

export default defineAuth(({ defaults }) => ({
  ...defaults,
  advanced: { ipAddress: { ipAddressHeaders: ["cf-connecting-ip"] }, database: { generateId: () => crypto.randomUUID() } },
  session: { cookieCache: { enabled: true, maxAge: 5 * 60 } },
  emailAndPassword: { enabled: true, minPasswordLength: 10, sendResetPassword: sendPasswordLink },
  plugins: [
    admin({ ac: access.ac, roles: access.roles, defaultRole: "member", adminRoles: ["owner", "admin"] }),
  ],
  hooks: { before: closeSignUp },
  databaseHooks: { user: { create: { before: firstUserIsOwner } } },
}))
