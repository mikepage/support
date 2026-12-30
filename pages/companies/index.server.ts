import { defineHandler, type InferProps } from "void"
import { access } from "../../lib/access.ts"
import { createCompany, listCompanies } from "../../lib/companies.ts"
import { seeOther } from "../../lib/pages.ts"
import { CompanyInput, CompanyList } from "../../lib/schemas.ts"

export type Props = InferProps<typeof loader>

/** ?q= and ?page=. */
export const loader = defineHandler(async (c) => {
  const m = await access.requireRole(c, { company: ["list"] })
  const parsed = CompanyList.safeParse({ q: c.req.query("q") || undefined, page: c.req.query("page") || undefined })
  const query = parsed.success ? parsed.data : CompanyList.parse({})
  const { items, more } = await listCompanies(m, query)
  return { companies: items, more, ...query, can: { create: access.can(m.role, { company: ["create"] }), import: access.can(m.role, { company: ["manage"] }) } }
})

export const actions = {
  create: defineHandler.withValidator({ body: CompanyInput })(async (c, { body }) => seeOther(`/companies/${await createCompany(await access.requireRole(c, { company: ["create"] }), body)}`)),
}
