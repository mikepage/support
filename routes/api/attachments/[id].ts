// GET /api/attachments/:id            shown when its type is safe, else a download
// GET /api/attachments/:id?download=1 a download
//
// After EmailFlare's attachments route (https://github.com/0xdps/emailflare),
// Elastic License 2.0: lib/mail/LICENSE.emailflare. A sender picks the type
// and the bytes, and this is the app's own origin: only types that can't run
// a script are shown. HTML and SVG never are.
import { defineHandler } from "void"
import { access } from "../../../lib/access.ts"
import { getAttachment } from "../../../lib/conversations.ts"
import { IdParams } from "../../../lib/schemas.ts"

const shown = /^(image\/(png|jpe?g|gif|webp|avif|bmp)|application\/pdf|text\/plain)$/
const disposition = (kind: "inline" | "attachment", filename: string) => {
  const clean = filename.replace(/[\p{Cc}"\\/]/gu, "_").trim() || "attachment"
  return `${kind}; filename="${clean.replace(/[^\x20-\x7e]/g, "_")}"; filename*=UTF-8''${encodeURIComponent(clean)}`
}

export const GET = defineHandler.withValidator({ params: IdParams })(async (c, { params }) => {
  const { file, object } = await getAttachment(await access.requireRole(c, { conversation: ["read"] }), params.id)
  const type = file.contentType.split(";")[0]!.trim().toLowerCase()
  const safe = shown.test(type)
  return new Response(object.body, {
    headers: {
      "content-type": !safe ? "application/octet-stream" : type === "text/plain" ? "text/plain; charset=utf-8" : type,
      "content-disposition": disposition(safe && c.req.query("download") !== "1" ? "inline" : "attachment", file.filename),
      "content-length": String(object.size),
      "x-content-type-options": "nosniff",
      // Chrome's PDF viewer doesn't run in a sandbox.
      "content-security-policy": type === "application/pdf" ? "default-src 'none'" : "default-src 'none'; sandbox",
      "cache-control": "private, max-age=3600",
    },
  })
})
