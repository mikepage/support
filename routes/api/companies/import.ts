// POST /api/companies/import: customers from a file another system exported
// (lib/company-import.ts). Says how many of each there were.
import { defineHandler } from "void"
import { access } from "../../../lib/access.ts"
import { importCompanies } from "../../../lib/company-import.ts"
import { CompanyFile } from "../../../lib/schemas.ts"

export const POST = defineHandler.withValidator({ body: CompanyFile })(async (c, { body }) => importCompanies(await access.requireRole(c, { company: ["manage"] }), body.csv))
