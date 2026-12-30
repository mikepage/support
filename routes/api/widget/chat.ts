// /api/widget/chat?mailbox=: a visitor's own conversation.
//   POST { email, text }  starts one, and answers its token
//   GET                   reads it
// The token is in `Authorization: Bearer …`. The _middleware here checks the
// website and the limits first.
import { defineHandler } from "void"
import { ChatStart } from "../../../lib/schemas.ts"
import { readChat, startChat, tokenOf } from "../../../lib/widget.ts"

export const OPTIONS = defineHandler((c) => c.body(null, 204))

export const GET = defineHandler((c) => readChat(c.get("widget").mailbox, tokenOf(c)))

export const POST = defineHandler.withValidator({ body: ChatStart })((c, { body }) => {
  const { mailbox, website } = c.get("widget")
  return startChat(mailbox, website, body)
})
