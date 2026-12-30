import { defineHandler, type InferProps } from "void"
import { access } from "../lib/access.ts"
import { deleteSavedReply, listSavedReplies, saveSavedReply } from "../lib/mailboxes.ts"
import { seeOther } from "../lib/pages.ts"
import { IdInput, SavedReplyInput } from "../lib/schemas.ts"

export type Props = InferProps<typeof loader>

export const loader = defineHandler(async (c) => {
  const m = await access.requireRole(c, { savedReply: ["list"] })
  return { replies: await listSavedReplies(m), can: { write: access.can(m.role, { savedReply: ["create", "update"] }), delete: access.can(m.role, { savedReply: ["delete"] }) } }
})

export const actions = {
  create: defineHandler.withValidator({ body: SavedReplyInput })(async (c, { body }) => {
    await saveSavedReply(await access.requireRole(c, { savedReply: ["create"] }), body)
    return seeOther("/replies")
  }),
  update: defineHandler.withValidator({ body: SavedReplyInput.extend(IdInput.shape) })(async (c, { body }) => {
    await saveSavedReply(await access.requireRole(c, { savedReply: ["update"] }), body)
    return seeOther("/replies")
  }),
  delete: defineHandler.withValidator({ body: IdInput })(async (c, { body }) => {
    await deleteSavedReply(await access.requireRole(c, { savedReply: ["delete"] }), body.id)
    return seeOther("/replies")
  }),
}
