import { defineHandler, type InferProps } from "void"
import * as z from "zod"
import { access } from "../../lib/access.ts"
import { assistantOn } from "../../lib/assistant.ts"
import { addNote, addTag, assign, getConversation, removeTag, setStatus, setUnread, unblock } from "../../lib/conversations.ts"
import { loadInbox } from "../../lib/inbox.ts"
import { listSavedReplies } from "../../lib/mailboxes.ts"
import { forward, reply, retry } from "../../lib/mail/outbound.ts"
import { back, seeOther } from "../../lib/pages.ts"
import { AssignInput, BlockInput, ConversationStatus, EmailInput, ForwardInput, IdInput, MergeInput, NoteInput, ReplyInput, TagInput } from "../../lib/schemas.ts"
import { blockSender, merge, mergedInto } from "../../lib/triage.ts"
import { i18n } from "../../src/messages.ts"

export type Props = InferProps<typeof loader>

type Context = { req: { param(name: "id"): string; header(name: string): string | undefined; url: string } }
const id = (c: Context) => c.req.param("id")
const here = (c: Context) => back(c, `/inbox/${id(c)}`)

export const loader = defineHandler(async (c) => {
  const m = await access.requireRole(c, { conversation: ["read"] })
  const moved = await mergedInto(id(c))
  if (moved) return seeOther(`/inbox/${moved}`)
  const [inbox, conversation, savedReplies] = await Promise.all([loadInbox(c, m), getConversation(m, id(c)), listSavedReplies(m)])
  return { inbox, conversation, people: inbox.people, me: m.userId, savedReplies, assistant: assistantOn(), canErase: access.can(m.role, { customer: ["delete"] }) }
})

export const actions = {
  reply: defineHandler.withValidator({ body: ReplyInput })(async (c, { body }) => {
    await reply(await access.requireRole(c, { conversation: ["update"] }), id(c), body)
    return here(c)
  }),
  forward: defineHandler.withValidator({ body: ForwardInput })(async (c, { body }) => {
    await forward(await access.requireRole(c, { conversation: ["update"] }), id(c), body)
    return here(c)
  }),
  note: defineHandler.withValidator({ body: NoteInput })(async (c, { body }) => {
    await addNote(await access.requireRole(c, { conversation: ["update"] }), id(c), body.text)
    return here(c)
  }),
  retry: defineHandler.withValidator({ body: IdInput })(async (c, { body }) => {
    await retry(await access.requireRole(c, { conversation: ["update"] }), id(c), body.id)
    return here(c)
  }),
  status: defineHandler.withValidator({ body: ConversationStatus })(async (c, { body }) => {
    await setStatus(await access.requireRole(c, { conversation: ["update"] }), id(c), body)
    return here(c)
  }),
  unread: defineHandler.withValidator({ body: z.object({ unread: z.boolean() }) })(async (c, { body }) => {
    await setUnread(await access.requireRole(c, { conversation: ["update"] }), id(c), body.unread)
    return here(c)
  }),
  assign: defineHandler.withValidator({ body: AssignInput })(async (c, { body }) => {
    await assign(await access.requireRole(c, { conversation: ["update"] }), id(c), body.assigneeId)
    return here(c)
  }),
  tag: defineHandler.withValidator({ body: TagInput })(async (c, { body }) => {
    await addTag(await access.requireRole(c, { conversation: ["update"] }), id(c), body.tag)
    return here(c)
  }),
  untag: defineHandler.withValidator({ body: TagInput })(async (c, { body }) => {
    await removeTag(await access.requireRole(c, { conversation: ["update"] }), id(c), body.tag)
    return here(c)
  }),
  block: defineHandler.withValidator({ body: BlockInput })(async (c, { body }) => {
    await blockSender(await access.requireRole(c, { conversation: ["update"] }), id(c), body.blocked)
    return here(c)
  }),
  merge: defineHandler.withValidator({ body: MergeInput })(async (c, { body }) => {
    await merge(await access.requireRole(c, { conversation: ["update"] }), id(c), body.from, (subject) => i18n.t(c, "merge.note", { subject }))
    return here(c)
  }),
  unblock: defineHandler.withValidator({ body: EmailInput })(async (c, { body }) => {
    await unblock(await access.requireRole(c, { conversation: ["update"] }), id(c), body.email)
    return here(c)
  }),
}
