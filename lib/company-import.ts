// A list of customers from another system, as the CSV file it exports. A row needs a
// name and a website or mail address of the company's own; the columns are
// found by their name, in English or Dutch.
import { accessError } from "./errors.ts"
import { saveCompanies, type CompanyRow, type Facts } from "./companies.ts"
import type { Caller } from "./roles.ts"
import { typedDomain } from "./sender-domain.ts"

/** The cells of a CSV file, with ";", "," or a tab between them, whichever its first line has most of. */
export const parseCsv = (text: string) => {
  const input = text.replace(/^\uFEFF/, "")
  const head = input.split("\n", 1)[0]!
  const between = [";", ",", "\t"].sort((a, b) => head.split(b).length - head.split(a).length)[0]!
  const rows: string[][] = [[]]
  let cell = ""
  let quoted = false
  for (let i = 0; i < input.length; i++) {
    const c = input[i]!
    if (quoted) {
      if (c !== '"') cell += c
      else if (input[i + 1] === '"') cell += input[++i]!
      else quoted = false
    } else if (c === '"' && !cell) quoted = true
    else if (c === between || c === "\n") {
      rows.at(-1)!.push(cell.trim())
      cell = ""
      if (c === "\n") rows.push([])
    } else cell += c
  }
  rows.at(-1)!.push(cell.trim())
  return rows.filter((row) => row.some(Boolean))
}

const columns = {
  name: ["company name", "bedrijfsnaam", "company", "bedrijf", "customer", "klant", "name", "naam"],
  domain: ["domain", "domein", "domain name", "domeinnaam", "primary domain", "hoofddomein", "website"],
  email: ["email", "e-mail", "email address", "e-mailadres", "administrative email"],
  customerNumber: ["customer number", "klantnummer"],
  city: ["locality", "city", "town", "plaats", "plaatsnaam", "woonplaats"],
  country: ["country", "land"],
  phone: ["phone", "phone number", "telefoon", "telefoonnummer"],
  industry: ["industry", "category", "branche", "categorie"],
} as const
const longest = { name: 100, customerNumber: 40, city: 80, country: 60, phone: 40, industry: 60 }

/** One row for each domain. A domain with several names belongs to none of them: it is their web agency's, say. */
export const oneEach = (rows: CompanyRow[]) =>
  [...Map.groupBy(rows, (row) => row.domain).values()].filter((same) => same.every((row) => row.facts.name === same[0]!.facts.name)).map((same) => same[0]!)

/** The companies in a file. `skipped`: rows without a domain of their own, or with one that is in it more than once. */
export const companiesIn = (text: string) => {
  const [head = [], ...rows] = parseCsv(text)
  const titles = head.map((title) => title.toLowerCase().replaceAll("_", " "))
  const at = Object.fromEntries(Object.entries(columns).map(([field, names]) => [field, names.map((name) => titles.indexOf(name)).find((i) => i >= 0) ?? -1])) as Record<keyof typeof columns, number>
  if (at.name < 0 || (at.domain < 0 && at.email < 0)) throw accessError(400, "The file needs a column with the name and one with the email or website.", "IMPORT_COLUMNS")
  const found = rows.flatMap((row) => {
    const cell = (field: keyof typeof columns) => row[at[field]] ?? ""
    const domain = typedDomain(cell("domain")) ?? typedDomain(cell("email"))
    const facts = Object.fromEntries((Object.keys(longest) as (keyof typeof longest)[]).map((field) => [field, cell(field).slice(0, longest[field])])) as Facts
    return domain && facts.name ? [{ domain, facts }] : []
  })
  const own = oneEach(found)
  return { rows: own, skipped: rows.length - own.length }
}

export const importCompanies = async (m: Caller, text: string) => {
  const { rows, skipped } = companiesIn(text)
  const result = await saveCompanies(m, rows)
  return { ...result, skipped: result.skipped + skipped }
}
export type CompanyImport = Awaited<ReturnType<typeof importCompanies>>
