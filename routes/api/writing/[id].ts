// POST /api/writing/:id { writing }: the caller is writing an answer in this
// conversation, or stopped. Answers the names of colleagues who are too.
import { defineHandler } from "void"
import * as z from "zod"
import { access } from "../../../lib/access.ts"
import { setWriting } from "../../../lib/conversations.ts"
import { IdParams } from "../../../lib/schemas.ts"

export const POST = defineHandler.withValidator({ params: IdParams, body: z.object({ writing: z.boolean() }) })(async (c, { params, body }) => ({
  names: await setWriting(await access.requireRole(c, { conversation: ["update"] }), params.id, body.writing),
}))
