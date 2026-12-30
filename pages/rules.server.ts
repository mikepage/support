import { defineHandler, type InferProps } from "void"
import { access } from "../lib/access.ts"
import { listTags, teammates } from "../lib/conversations.ts"
import { listMailboxes, listSavedReplies } from "../lib/mailboxes.ts"
import { seeOther } from "../lib/pages.ts"
import { createRule, deleteRule, listRules, raiseRule, switchRule, updateRule } from "../lib/rules.ts"
import { IdInput, RuleInput, RuleSwitch, RuleUpdate } from "../lib/schemas.ts"

export type Props = InferProps<typeof loader>

export const loader = defineHandler(async (c) => {
  const m = await access.requireRole(c, { rule: ["list"] })
  const [rules, mailboxes, replies, people, tags] = await Promise.all([listRules(m), listMailboxes(m), listSavedReplies(m), teammates(), listTags()])
  return { rules, mailboxes: mailboxes.map(({ id, name }) => ({ id, name })), replies: replies.map(({ id, title }) => ({ id, name: title })), people, tags, canManage: access.can(m.role, { rule: ["manage"] }) }
})

const manage = { rule: ["manage" as const] }
export const actions = {
  create: defineHandler.withValidator({ body: RuleInput })(async (c, { body }) => {
    await createRule(await access.requireRole(c, manage), body)
    return seeOther("/rules")
  }),
  update: defineHandler.withValidator({ body: RuleUpdate })(async (c, { body }) => {
    await updateRule(await access.requireRole(c, manage), body)
    return seeOther("/rules")
  }),
  switch: defineHandler.withValidator({ body: RuleSwitch })(async (c, { body }) => {
    await switchRule(await access.requireRole(c, manage), body.id, body.on)
    return seeOther("/rules")
  }),
  raise: defineHandler.withValidator({ body: IdInput })(async (c, { body }) => {
    await raiseRule(await access.requireRole(c, manage), body.id)
    return seeOther("/rules")
  }),
  delete: defineHandler.withValidator({ body: IdInput })(async (c, { body }) => {
    await deleteRule(await access.requireRole(c, manage), body.id)
    return seeOther("/rules")
  }),
}
