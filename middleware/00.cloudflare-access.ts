// Behind Cloudflare Access (lib/cloudflare-access.ts), a 401 for every request
// without a session, before any page or route runs. Void has checked Access's
// token by now, and made it the session. Mail doesn't pass here: it comes to
// email/_default.ts, which has no web address.
import { defineMiddleware } from "void"
import { getSession } from "void/auth"
import { viaAccess } from "../lib/cloudflare-access.ts"

const message = "Sign in through Cloudflare Access. If you did, ask an owner or admin to add you."

export default defineMiddleware(async (c, next) => {
  if (!viaAccess() || getSession()) return next()
  const headers = { "cache-control": "no-store" }
  if (c.req.path.startsWith("/api/") || c.req.path === "/mcp") return Response.json({ error: message, code: "ACCESS_REQUIRED" }, { status: 401, headers })
  return new Response(`${message}\n`, { status: 401, headers: { ...headers, "content-type": "text/plain; charset=utf-8" } })
})
