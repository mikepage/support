// Which conversation a mail belongs to: the parts without a database.
//
// From EmailFlare (https://github.com/0xdps/emailflare), Elastic License 2.0:
// lib/mail/LICENSE.emailflare. Changed: our own marker, every Re:/Fwd: prefix
// is stripped (Dutch and German ones too), and references are one list.
//
// Every mail we send carries a token in its Reply-To address:
//
//   From:     support@example.com
//   Reply-To: support+t_<token>@example.com
//
// The answer comes in at that address, whatever the mail client does with the
// In-Reply-To and References headers. Those are the second way to find the
// conversation, the subject the third.

const marker = "t_"
const tokenPattern = /\+t_([a-z0-9]+)$/

const split = (address: string) => {
  const at = address.lastIndexOf("@")
  return at === -1 ? { local: address, domain: "" } : { local: address.slice(0, at), domain: address.slice(at) }
}

/** The mailbox's address with the token, for Reply-To. */
export const replyToAddress = (mailbox: string, token: string) => {
  const { local, domain } = split(mailbox)
  return `${local}+${marker}${token}${domain}`
}

/** An address to show: without a token of ours. One of our own inboxes can write to the other, and has it in its Reply-To. */
export const plainAddress = (address: string) => address.replace(/\+t_[0-9a-f]{24}(?=@)/i, "")

/** A new token: 96 random bits. Lowercase, since some mail servers lowercase addresses, and short, since a local part holds 64 characters. */
export const newToken = () => [...crypto.getRandomValues(new Uint8Array(12))].map((b) => b.toString(16).padStart(2, "0")).join("")

/** The mailbox a mail was sent to, and the token when its address has one. */
export const parseRecipient = (address: string): { mailbox: string; token: string | null } => {
  const { local, domain } = split(address.trim().toLowerCase())
  return { mailbox: local.replace(tokenPattern, "") + domain, token: tokenPattern.exec(local)?.[1] ?? null }
}

/** A Message-ID as stored: with its angle brackets. */
export const messageIdOf = (id: string | null | undefined) => {
  const bare = id?.trim().replace(/^<|>$/g, "")
  return bare ? `<${bare}>` : null
}

/** The mails this one answers, the nearest first: In-Reply-To, then References from the end. */
export const answeredIds = (inReplyTo: string | null | undefined, references: string | null | undefined): string[] => {
  const ids = [...(inReplyTo ?? "").split(/\s+/), ...(references ?? "").split(/\s+/).reverse()]
  return [...new Set(ids.map(messageIdOf).filter((id) => id !== null))].slice(0, 40)
}

/** The References header for an answer to a mail: its own references, then the mail. The oldest is kept, and the last ones. */
export const referencesFor = (references: string | null | undefined, messageId: string | null) => {
  const ids = [...(references ?? "").split(/\s+/).map(messageIdOf), messageId].filter((id) => id !== null)
  return (ids.length > 20 ? [ids[0]!, ...ids.slice(-19)] : ids).join(" ") || null
}

const prefix = /^\s*(re|fwd?|antw|betr|doorst|aw|wg)\s*:\s*/i

/** Whether a subject says it is an answer or a forward. */
export const isReplySubject = (subject: string | null | undefined) => prefix.test(subject ?? "")

/** A subject without its Re: and Fwd: prefixes, to compare. */
export const bareSubject = (subject: string | null | undefined) => {
  let bare = subject ?? ""
  while (prefix.test(bare)) bare = bare.replace(prefix, "")
  return bare.replace(/\s+/g, " ").trim().toLowerCase()
}

export const forwardSubject = (subject: string) => (/^\s*fwd?\s*:/i.test(subject) ? subject : `Fwd: ${subject}`)

export const replySubject = (subject: string) => (isReplySubject(subject) ? subject : `Re: ${subject}`)
