import { defineHandler, type InferProps } from "void"
import { access } from "../../lib/access.ts"
import { loadInbox } from "../../lib/inbox.ts"
import { listMailboxes } from "../../lib/mailboxes.ts"
import { compose } from "../../lib/mail/outbound.ts"
import { seeOther } from "../../lib/pages.ts"
import { ComposeInput } from "../../lib/schemas.ts"

export type Props = InferProps<typeof loader>

export const loader = defineHandler(async (c) => {
  const m = await access.requireRole(c, { conversation: ["create", "list"] })
  const [inbox, mailboxes] = await Promise.all([loadInbox(c, m), listMailboxes(m)])
  return { inbox, signatures: mailboxes.map((b) => ({ mailboxId: b.id, text: b.signature, html: b.signatureHtml })) }
})

/** On this page, so what is wrong with a mail shows here, with what was typed. */
export const actions = {
  compose: defineHandler.withValidator({ body: ComposeInput })(async (c, { body }) => {
    const id = await compose(await access.requireRole(c, { conversation: ["create"] }), body)
    return seeOther(`/inbox/${id}`)
  }),
}
