// Cloudflare Access as the sign-in (void/auth/cloudflare-access, in auth.ts),
// on when env.ts's CF_ACCESS_TEAM_DOMAIN or CF_ACCESS_AUD is set. Access
// checks who someone is; only invited users get in (lib/users.ts). One value
// without the other lets nobody in.
import { env } from "void/env"

/** Whether Access signs people in. */
export const viaAccess = () => !!(env.CF_ACCESS_TEAM_DOMAIN || env.CF_ACCESS_AUD)

/** Where signing out goes: Access's logout (or it signs you straight back in), else the sign-in page. */
export const signOutPath = () => (viaAccess() ? "/cdn-cgi/access/logout" : "/sign-in")
