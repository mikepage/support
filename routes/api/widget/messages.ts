// POST /api/widget/messages?mailbox= { text }: another message in the
// visitor's own conversation (the token in `Authorization: Bearer …`).
// Answers the conversation.
import { defineHandler } from "void"
import { ChatMessage } from "../../../lib/schemas.ts"
import { tokenOf, writeChat } from "../../../lib/widget.ts"

export const OPTIONS = defineHandler((c) => c.body(null, 204))

export const POST = defineHandler.withValidator({ body: ChatMessage })((c, { body }) => writeChat(c.get("widget").mailbox, tokenOf(c), body))
