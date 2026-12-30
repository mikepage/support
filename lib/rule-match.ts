// Whether a mail fits a rule's conditions. No database: test/rules.test.ts
// calls it as it is.
import type { RuleCondition } from "./schemas.ts"

export interface Facts {
  /** The address and the name a mail came from, and where an answer goes. */
  sender: string[]
  subject: string
  body: string
  mailboxId: string
  tags: string[]
  files: number
}

/** Monday to Friday, 9:00 to 17:00 in the Netherlands. Holidays count as office days. */
export const inOfficeHours = (now: Date) => {
  const parts = new Intl.DateTimeFormat("en-GB", { timeZone: "Europe/Amsterdam", weekday: "short", hour: "2-digit", hourCycle: "h23" }).formatToParts(now)
  const part = (type: string) => parts.find((p) => p.type === type)!.value
  const hour = Number(part("hour"))
  return !["Sat", "Sun"].includes(part("weekday")) && hour >= 9 && hour < 17
}

const holds = (c: RuleCondition, facts: Facts, now: Date): boolean => {
  if (c.field === "files") return facts.files > 0 === (c.op === "yes")
  if (c.field === "office") return inOfficeHours(now) === (c.op === "yes")
  if (c.field === "mailbox") return (facts.mailboxId === c.value) === (c.op === "is")
  const value = c.value.toLowerCase()
  if (c.field === "tag") return facts.tags.some((tag) => tag.toLowerCase() === value) === (c.op === "is")
  const texts = (c.field === "sender" ? facts.sender : [facts[c.field]]).map((text) => text.toLowerCase())
  if (c.op === "is") return texts.some((text) => text.trim() === value)
  // "invoice, factuur": one of them is enough.
  const words = value.split(",").map((word) => word.trim()).filter(Boolean)
  return texts.some((text) => words.some((word) => text.includes(word))) === (c.op === "contains")
}

/** A rule without conditions fits every mail. */
export const fits = (rule: { match: "all" | "any"; conditions: RuleCondition[] }, facts: Facts, now: Date) =>
  !rule.conditions.length || (rule.match === "all" ? rule.conditions.every((c) => holds(c, facts, now)) : rule.conditions.some((c) => holds(c, facts, now)))
