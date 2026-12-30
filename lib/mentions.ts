// "@Sam" in a note. No imports: the pages use it too.
export interface Person {
  id: string
  name: string
}
type Part = { text: string; people: Person[] }

const escape = (text: string) => text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")

/** The note in parts, those that name a colleague with who they are: more than one when they share the name. */
export const mentionParts = (text: string, people: Person[]): Part[] => {
  // The longest name first: "@Sam Smit" is not Sam.
  const names = [...new Set(people.map((p) => p.name.trim().toLowerCase()).filter(Boolean))].sort((a, b) => b.length - a.length)
  if (!names.length) return [{ text, people: [] }]
  const found = new RegExp(`(?<![\\p{L}\\p{N}._%+-])@(?:${names.map(escape).join("|")})(?![\\p{L}\\p{N}_])`, "giu")
  const parts: Part[] = []
  let at = 0
  for (const match of text.matchAll(found)) {
    if (match.index > at) parts.push({ text: text.slice(at, match.index), people: [] })
    parts.push({ text: match[0], people: people.filter((p) => p.name.trim().toLowerCase() === match[0].slice(1).toLowerCase()) })
    at = match.index + match[0].length
  }
  if (at < text.length) parts.push({ text: text.slice(at), people: [] })
  return parts
}

export const mentionedIn = (text: string, people: Person[]): string[] => [...new Set(mentionParts(text, people).flatMap((p) => p.people.map((x) => x.id)))]

/** What is typed after an "@" just before the caret, and who fits; null when there is no such "@". */
export const mentionAt = <P extends Person>(text: string, caret: number, people: P[]): { from: number; people: P[] } | null => {
  const typed = /(?:^|[\s(])@([^\s@]*)$/.exec(text.slice(0, caret))
  if (!typed) return null
  const start = typed[1]!.toLowerCase()
  const fits = people.filter((p) => p.name.toLowerCase().split(/\s+/).some((word) => word.startsWith(start)))
  return fits.length ? { from: caret - start.length - 1, people: fits.slice(0, 6) } : null
}
