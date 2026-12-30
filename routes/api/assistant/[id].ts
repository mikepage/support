// POST /api/assistant/:id { instruction, draft }: what the assistant suggests
// for this conversation (lib/assistant.ts). Changes nothing.
import { defineHandler } from "void"
import { access } from "../../../lib/access.ts"
import { suggest } from "../../../lib/assistant.ts"
import { AssistantInput, IdParams } from "../../../lib/schemas.ts"
import { i18n } from "../../../src/messages.ts"

export const POST = defineHandler.withValidator({ params: IdParams, body: AssistantInput })(async (c, { params, body }) => suggest(await access.requireRole(c, { conversation: ["update"] }), params.id, body, i18n.locale(c)))
