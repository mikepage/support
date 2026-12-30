// POST /api/erase: removes everything of a customer for good (lib/erase.ts).
import { defineHandler } from "void"
import { access } from "../../../lib/access.ts"
import { erase } from "../../../lib/erase.ts"
import { EmailInput } from "../../../lib/schemas.ts"

export const POST = defineHandler.withValidator({ body: EmailInput })(async (c, { body }) => {
  await erase(await access.requireRole(c, { customer: ["delete"] }), body.email)
  return { ok: true }
})
