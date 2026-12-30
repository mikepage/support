import { defineHandler, type InferProps } from "void"
import { access } from "../../lib/access.ts"
import { addDomain, addPerson, deleteCompany, getCompany, removePerson, updateCompany } from "../../lib/companies.ts"
import { refreshCompany } from "../../lib/company-info.ts"
import { seeOther } from "../../lib/pages.ts"
import { CompanyFields, DomainInput, EmailInput, IdInput } from "../../lib/schemas.ts"

export type Props = InferProps<typeof loader>

const id = (c: { req: { param(name: "id"): string } }) => c.req.param("id")
const update = { company: ["update" as const] }

export const loader = defineHandler(async (c) => {
  const m = await access.requireRole(c, { company: ["read"] })
  return { company: await getCompany(m, id(c)), can: { update: access.can(m.role, update), delete: access.can(m.role, { company: ["delete"] }) } }
})

export const actions = {
  update: defineHandler.withValidator({ body: CompanyFields })(async (c, { body }) => {
    await updateCompany(await access.requireRole(c, update), id(c), body)
    return seeOther(`/companies/${id(c)}`)
  }),
  refresh: defineHandler(async (c) => {
    await refreshCompany(await access.requireRole(c, update), id(c))
    return seeOther(`/companies/${id(c)}`)
  }),
  domain: defineHandler.withValidator({ body: DomainInput })(async (c, { body }) => {
    await addDomain(await access.requireRole(c, update), id(c), body.domain)
    return seeOther(`/companies/${id(c)}`)
  }),
  person: defineHandler.withValidator({ body: EmailInput })(async (c, { body }) => {
    await addPerson(await access.requireRole(c, update), id(c), body.email)
    return seeOther(`/companies/${id(c)}`)
  }),
  leave: defineHandler.withValidator({ body: IdInput })(async (c, { body }) => {
    await removePerson(await access.requireRole(c, update), id(c), body.id)
    return seeOther(`/companies/${id(c)}`)
  }),
  delete: defineHandler(async (c) => {
    await deleteCompany(await access.requireRole(c, { company: ["delete"] }), id(c))
    return seeOther("/companies")
  }),
}
