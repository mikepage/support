// POST /api/erase/find: what there is of a customer, before erasing it
// (lib/erase.ts). A POST, so the address is in no URL or log.
import { defineHandler } from "void"
import { access } from "../../../lib/access.ts"
import { findCustomer } from "../../../lib/erase.ts"
import { EmailInput } from "../../../lib/schemas.ts"

export const POST = defineHandler.withValidator({ body: EmailInput })(async (c, { body }) => {
  c.header("cache-control", "no-store")
  return findCustomer(await access.requireRole(c, { customer: ["delete"] }), body.email)
})
