// Files for an answer that is still being written. They wait in R2 under the
// writer's own id, so nobody can send a file that someone else uploaded, and
// move to the message when it is sent. A bucket rule deletes what was never
// sent.
import { storage } from "void/storage"
import { accessError } from "./errors.ts"
import type { Caller } from "./roles.ts"

/** Together, for one mail. Cloudflare takes 25 MB, and base64 makes a file a third larger. */
export const largestUpload = 15 * 1024 * 1024

const keyOf = (m: Caller, id: string) => `uploads/${m.userId}/${id}`
const tooLarge = () => accessError(413, "Files can be 15 MB together.", "FILES_TOO_LARGE")

export const saveUpload = async (m: Caller, file: { filename: string; contentType: string; content: ArrayBuffer }) => {
  if (file.content.byteLength > largestUpload) throw tooLarge()
  const id = crypto.randomUUID()
  const filename = file.filename.replace(/[\p{Cc}"\\/]/gu, "_").trim().slice(0, 200) || "attachment"
  // R2 metadata travels as headers: ASCII only.
  await storage.put(keyOf(m, id), file.content, { customMetadata: { filename: encodeURIComponent(filename), contentType: file.contentType.slice(0, 100) } })
  return { id, filename, size: file.content.byteLength }
}

/** Copies the writer's uploads to a message; the rows for `attachments`. */
export const claimUploads = async (m: Caller, messageId: string, ids: string[]) => {
  const rows = []
  let total = 0
  for (const id of new Set(ids)) {
    const object = await storage.get(keyOf(m, id))
    if (!object) throw accessError(409, "A file is gone. Add it again.", "UPLOAD_GONE")
    if ((total += object.size) > largestUpload) throw tooLarge()
    const key = `attachments/${messageId}/${id}`
    await storage.put(key, await object.arrayBuffer(), { httpMetadata: { contentType: "application/octet-stream" } })
    rows.push({ id, messageId, filename: decodeURIComponent(object.customMetadata?.["filename"] ?? "attachment"), contentType: object.customMetadata?.["contentType"] || "application/octet-stream", size: object.size, key, contentId: null })
  }
  return rows
}

/** Back to the writer, for a mail that didn't go out after all. */
export const returnUploads = async (m: Caller, files: { id: string; key: string; filename: string; contentType: string }[]) => {
  for (const file of files) {
    const object = await storage.get(file.key)
    if (object) await storage.put(keyOf(m, file.id), await object.arrayBuffer(), { customMetadata: { filename: encodeURIComponent(file.filename), contentType: file.contentType } })
  }
}

export const dropFiles = async (files: { key: string }[]) => {
  if (files.length) await storage.delete(files.map((f) => f.key))
}

export const dropUploads = async (m: Caller, ids: string[]) => {
  if (ids.length) await storage.delete(ids.map((id) => keyOf(m, id)))
}
