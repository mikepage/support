// POST /api/uploads?name=photo.png with the file as the body: a file for an
// answer (lib/uploads.ts). Answers its id, for the reply action.
import { defineHandler } from "void"
import { access } from "../../lib/access.ts"
import { accessError } from "../../lib/errors.ts"
import { largestUpload, saveUpload } from "../../lib/uploads.ts"

export const POST = defineHandler(async (c) => {
  const m = await access.requireRole(c, { conversation: ["update"] })
  // Before reading it: a file over the limit isn't taken into memory.
  const size = Number(c.req.header("content-length") ?? Number.NaN)
  if (!(size <= largestUpload)) throw accessError(413, "Files can be 15 MB together.", "FILES_TOO_LARGE")
  return saveUpload(m, { filename: c.req.query("name") ?? "", contentType: c.req.header("content-type") ?? "", content: await c.req.raw.arrayBuffer() })
})
