import { defineHandler, type InferProps } from "void"
import { access } from "../lib/access.ts"
import { configured, listImports, resumeImport, startImport, stopImport } from "../lib/import/index.ts"
import { listMailboxes } from "../lib/mailboxes.ts"
import { seeOther } from "../lib/pages.ts"
import { IdInput, ImportInput } from "../lib/schemas.ts"

export type Props = InferProps<typeof loader>

export const loader = defineHandler(async (c) => {
  const m = await access.requireRole(c, { import: ["manage"] })
  return { sources: configured(), mailboxes: (await listMailboxes(m)).map((b) => ({ id: b.id, name: b.name })), runs: await listImports(m) }
})

export const actions = {
  start: defineHandler.withValidator({ body: ImportInput })(async (c, { body }) => {
    await startImport(await access.requireRole(c, { import: ["manage"] }), body)
    return seeOther("/import")
  }),
  stop: defineHandler.withValidator({ body: IdInput })(async (c, { body }) => {
    await stopImport(await access.requireRole(c, { import: ["manage"] }), body.id)
    return seeOther("/import")
  }),
  resume: defineHandler.withValidator({ body: IdInput })(async (c, { body }) => {
    await resumeImport(await access.requireRole(c, { import: ["manage"] }), body.id)
    return seeOther("/import")
  }),
}
