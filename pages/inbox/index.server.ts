import { defineHandler, type InferProps } from "void"
import { access } from "../../lib/access.ts"
import { loadInbox } from "../../lib/inbox.ts"

export type Props = InferProps<typeof loader>

export const loader = defineHandler(async (c) => ({ inbox: await loadInbox(c, await access.requireRole(c, { conversation: ["list"] })) }))
