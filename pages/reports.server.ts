import { defineHandler, type InferProps } from "void"
import { access } from "../lib/access.ts"
import { listMailboxes } from "../lib/mailboxes.ts"
import { getReport } from "../lib/reports.ts"
import { periods, ReportQuery } from "../lib/schemas.ts"

export type Props = InferProps<typeof loader>

/** The period and mailbox are the URL's: ?days= and ?mailbox=, so a report can be linked. */
export const loader = defineHandler(async (c) => {
  const m = await access.requireRole(c, { report: ["read"] })
  const mailboxes = (await listMailboxes(m)).map((b) => ({ id: b.id, name: b.name }))
  const days = ReportQuery.shape.days.safeParse(c.req.query("days") || undefined).data ?? 7
  const mailbox = mailboxes.find((b) => b.id === c.req.query("mailbox"))?.id
  return { periods, days, mailbox: mailbox ?? null, mailboxes, report: await getReport(m, { days, mailbox }) }
})
