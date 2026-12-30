// Who else a mail is for. No database: the pages use it too.
import { parseRecipient } from "./threading.ts"

/** In Cc, or in Bcc, of one mail. Cloudflare takes 50 people per mail, all together. */
export const mostCopies = 20

type Listed = { address?: string | undefined; group?: Listed[] | undefined }

const isAddress = (text: string) => /^[^\s@<>,;:"]+@[^\s@<>,;:"]+\.[^\s@<>,;:"]+$/.test(text)

/** The others a received mail was sent to: in To or Cc, without the sender and our own mailboxes. */
export const othersOn = (lists: (Listed[] | undefined)[], leaveOut: string[]): string[] => {
  const flat = (list: Listed[]): string[] => list.flatMap((a) => (a.group ? flat(a.group) : a.address ? [a.address.trim().toLowerCase()] : []))
  const skip = new Set(leaveOut)
  return [...new Set(lists.flatMap((list) => flat(list ?? [])))].filter((a) => isAddress(a) && a.length <= 254 && !skip.has(a) && !skip.has(parseRecipient(a).mailbox)).slice(0, mostCopies)
}

/** What someone typed or pasted in a Cc field, such as "Ada <ada@x.example>, bob@x.example". `wrong`: the first part that isn't an address. */
export const parseAddresses = (text: string): { addresses: string[]; wrong: string | null } => {
  const parts = text
    .split(/[,;\n]+/)
    .flatMap((part) => (part.includes("<") ? [/<([^<>]*)>/.exec(part)?.[1] ?? part] : part.split(/\s+/)))
    .map((part) => part.trim().toLowerCase())
    .filter(Boolean)
  return { addresses: [...new Set(parts)], wrong: parts.find((part) => !isAddress(part)) ?? null }
}

interface Mail {
  direction: "in" | "out" | "note"
  fromEmail: string | null
  replyTo: string | null
  toEmail: string | null
  cc: string[]
  bcc: string[]
  authentic: boolean | null
  automatic: boolean
  forwardOf: string | null
}

/** Everyone a mail in the conversation went to or came from. */
export const everyoneIn = (recipients: string[], thread: Pick<Mail, "direction" | "toEmail" | "cc" | "bcc">[]) => [
  ...new Set([...recipients, ...thread.flatMap((m) => (m.direction === "note" ? [] : [...m.cc, ...m.bcc, ...(m.direction === "out" && m.toEmail ? [m.toEmail] : [])]))]),
]

/**
 * Who gets a copy of an answer to `contact` unless the writer changes it:
 * whoever was on the last mail. Only people that the contact or we brought in
 * count. Anyone who has the mail's address can write into a conversation, or
 * pretend to be the contact, and must not get our answers that way.
 */
export const copiesFor = (contact: string, thread: Mail[]): string[] => {
  const known = new Set([contact])
  let current: string[] = []
  for (const m of thread) {
    if (m.direction === "note" || m.automatic || m.forwardOf) continue
    const writer = m.direction === "in" ? (m.replyTo ?? m.fromEmail) : m.toEmail
    // Ours to someone else than the contact, such as a supplier, is between us and them.
    if (!writer || (m.direction === "in" ? m.authentic === false || !known.has(writer) : writer !== contact)) continue
    current = [writer, ...m.cc]
    for (const address of current) known.add(address)
  }
  return [...new Set(current)].filter((address) => address !== contact).slice(0, mostCopies)
}
