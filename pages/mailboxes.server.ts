import { defineHandler, type InferProps } from "void"
import { access } from "../lib/access.ts"
import { createMailbox, deleteMailbox, listMailboxes, updateMailbox } from "../lib/mailboxes.ts"
import { seeOther } from "../lib/pages.ts"
import { IdInput, MailboxInput } from "../lib/schemas.ts"
import * as z from "zod"

export type Props = InferProps<typeof loader>

export const loader = defineHandler(async (c) => {
  const m = await access.requireRole(c, { mailbox: ["list"] })
  return {
    mailboxes: (await listMailboxes(m)).map((b) => ({ id: b.id, name: b.name, address: b.address, inboundAddress: b.inboundAddress === b.address ? "" : b.inboundAddress, signature: b.signatureHtml || b.signature, websites: b.websites.join("\n") })),
    /** For the chat widget's script tag. */
    origin: new URL(c.req.url).origin,
    canManage: access.can(m.role, { mailbox: ["manage"] }),
  }
})

export const actions = {
  create: defineHandler.withValidator({ body: MailboxInput })(async (c, { body }) => {
    await createMailbox(await access.requireRole(c, { mailbox: ["manage"] }), body)
    return seeOther("/mailboxes")
  }),
  update: defineHandler.withValidator({ body: z.intersection(IdInput, MailboxInput) })(async (c, { body: { id, ...input } }) => {
    await updateMailbox(await access.requireRole(c, { mailbox: ["manage"] }), id, input)
    return seeOther("/mailboxes")
  }),
  delete: defineHandler.withValidator({ body: IdInput })(async (c, { body }) => {
    await deleteMailbox(await access.requireRole(c, { mailbox: ["manage"] }), body.id)
    return seeOther("/mailboxes")
  }),
}
