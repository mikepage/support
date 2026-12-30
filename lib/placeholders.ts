// "{first name}" and the like in a saved reply, filled in when it is used.
// Imports nothing: the pages use it too.

const tokens = {
  first: ["first name", "voornaam"],
  full: ["name", "naam"],
  me: ["my name", "mijn naam"],
} as const
export type Placeholder = keyof typeof tokens
export const placeholders = Object.keys(tokens) as Placeholder[]

/** As it is written in a saved reply, in English or Dutch. Both always work. */
export const tokenOf = (kind: Placeholder, locale: string) => `{${tokens[kind][locale === "nl" ? 1 : 0]}}`

/** A name someone gave themselves in a mail. Null when it is an address, a link or nothing. */
const clean = (name: string | null | undefined) => {
  const plain = name?.replace(/[\p{Cc}\s]+/gu, " ").trim().replace(/^(["'])(.*)\1$/, "$2") ?? ""
  return plain && plain.length <= 60 && !/@|:\/\/|www\.|\.[a-z]{2,}\//i.test(plain) ? plain : null
}

/** "Bakker, Tom" is Tom too. */
const firstOf = (name: string | null) => (name?.includes(",") ? name.split(",")[1]!.trim() : name)?.split(" ")[0] || null

/** Without a name the placeholder goes, with the space before it: "Hi {first name}," becomes "Hi,". */
export const fillIn = (text: string, who: { customer: string | null | undefined; me: string | null | undefined }) => {
  const customer = clean(who.customer)
  const values: Record<Placeholder, string | null> = { first: firstOf(customer), full: customer, me: who.me?.trim() || null }
  return text.replace(/( ?)\{\s*([\p{L} ]+?)\s*\}/gu, (whole, space: string, token: string) => {
    const kind = placeholders.find((k) => (tokens[k] as readonly string[]).includes(token.toLowerCase().replace(/ +/g, " ")))
    if (!kind) return whole
    const value = values[kind]
    return value ? space + value : ""
  })
}
