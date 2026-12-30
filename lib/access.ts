// Roles (owner, admin, member, viewer) from lib/roles.ts, on
// `user.role`. Add resources here; auth.ts hands the roles to Better Auth's
// admin plugin, and routes check them with access.requireRole. Members do
// everything but `delete` and `manage`.
import { defineAccess } from "./roles.ts"

export const access = defineAccess({
  conversation: ["list", "read", "create", "update"],
  /** delete: everything we have of someone (lib/erase.ts). */
  customer: ["delete"],
  /** manage: importing a list. */
  company: ["list", "read", "create", "update", "delete", "manage"],
  mailbox: ["list", "manage"],
  savedReply: ["list", "create", "update", "delete"],
  rule: ["list", "manage"],
  view: ["list", "manage"],
  import: ["manage"],
  report: ["read"],
})
