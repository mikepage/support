// POST /api/undo/:id: takes a mail back that hasn't gone out yet, and answers
// with what was typed (lib/mail/undo.ts). Only for whoever wrote it.
import { defineHandler } from "void"
import { access } from "../../../lib/access.ts"
import { undo } from "../../../lib/mail/undo.ts"
import { IdParams } from "../../../lib/schemas.ts"

export const POST = defineHandler.withValidator({ params: IdParams })(async (c, { params }) => undo(await access.requireRole(c, { conversation: ["update"] }), params.id))
