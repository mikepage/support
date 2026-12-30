import { defineHandler, type InferProps } from "void"
import { access } from "../lib/access.ts"
import { listTags, teammates } from "../lib/conversations.ts"
import { listMailboxes } from "../lib/mailboxes.ts"
import { seeOther } from "../lib/pages.ts"
import { IdInput, ViewInput, ViewUpdate } from "../lib/schemas.ts"
import { createView, deleteView, listViews, raiseView, updateView } from "../lib/views.ts"

export type Props = InferProps<typeof loader>

export const loader = defineHandler(async (c) => {
  const m = await access.requireRole(c, { view: ["list"] })
  const [views, mailboxes, people, tags] = await Promise.all([listViews(m), listMailboxes(m), teammates(), listTags()])
  return {
    views: views.map(({ id, name, mailboxes: boxes, tags: with_, withoutTags, assignees, hours }) => ({ id, name, mailboxes: boxes, tags: with_, withoutTags, assignees, hours })),
    mailboxes: mailboxes.map(({ id, name }) => ({ id, name })),
    people,
    tags,
    canManage: access.can(m.role, { view: ["manage"] }),
  }
})

const manage = { view: ["manage" as const] }
export const actions = {
  create: defineHandler.withValidator({ body: ViewInput })(async (c, { body }) => {
    await createView(await access.requireRole(c, manage), body)
    return seeOther("/views")
  }),
  update: defineHandler.withValidator({ body: ViewUpdate })(async (c, { body }) => {
    await updateView(await access.requireRole(c, manage), body)
    return seeOther("/views")
  }),
  raise: defineHandler.withValidator({ body: IdInput })(async (c, { body }) => {
    await raiseView(await access.requireRole(c, manage), body.id)
    return seeOther("/views")
  }),
  delete: defineHandler.withValidator({ body: IdInput })(async (c, { body }) => {
    await deleteView(await access.requireRole(c, manage), body.id)
    return seeOther("/views")
  }),
}
