// POST /api/conversations: one change to the conversations picked in the list.
import { defineHandler } from "void"
import { access } from "../../lib/access.ts"
import { BulkInput } from "../../lib/schemas.ts"
import { changeMany } from "../../lib/triage.ts"

export const POST = defineHandler.withValidator({ body: BulkInput })(async (c, { body }) => {
  await changeMany(await access.requireRole(c, { conversation: ["update"] }), body)
  return { ok: true }
})
