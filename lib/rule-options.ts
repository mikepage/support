// What a rule can be made of. Apart from lib/schemas.ts, so the Rules page
// doesn't bring zod into the browser.
export const ruleTriggers = ["new", "reply", "waiting"] as const
export const ruleFields = ["sender", "subject", "body", "mailbox", "tag", "files", "office"] as const
/** What a field can be asked; the first is the default. */
export const ruleOps = {
  sender: ["contains", "excludes", "is"],
  subject: ["contains", "excludes", "is"],
  body: ["contains", "excludes"],
  mailbox: ["is", "isNot"],
  tag: ["is", "isNot"],
  files: ["yes", "no"],
  office: ["yes", "no"],
} as const satisfies Record<(typeof ruleFields)[number], readonly string[]>
