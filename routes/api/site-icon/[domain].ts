// GET /api/site-icon/:domain: a company's icon (lib/site-icon.ts), or 204.
import { defineHandler } from "void"
import { access } from "../../../lib/access.ts"
import { siteIcon } from "../../../lib/site-icon.ts"

export const GET = defineHandler(async (c) => {
  const icon = await siteIcon(await access.requireRole(c, { conversation: ["read"] }), c.req.param("domain") ?? "")
  if (!icon) return new Response(null, { status: 204, headers: { "cache-control": "private, max-age=3600" } })
  return new Response(icon.bytes, {
    headers: { "content-type": icon.type, "x-content-type-options": "nosniff", "content-security-policy": "default-src 'none'; sandbox", "cache-control": "private, max-age=86400" },
  })
})
