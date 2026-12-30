// Cloudflare Email Service: sending through the Worker's SEND_EMAIL binding,
// and reading what Email Routing found out about a received mail's sender.
//
// The binding itself rather than void/email's sendEmail: that one stops at
// 5 MB, and answers carry files. Cloudflare takes 25 MB.
import { Buffer } from "node:buffer"
import type { ParsedEmail } from "void/email"
import { env } from "void/env"
import { messageIdOf } from "./threading.ts"

export interface Mail {
  from: { email: string; name: string }
  to: string
  cc?: string[]
  bcc?: string[]
  replyTo?: { email: string; name: string }
  subject: string
  text: string
  html: string
  /** Cloudflare takes a fixed list, and refuses the mail for any other: Message-ID and Date are its own. */
  headers?: Record<string, string>
  /** `contentId`: a picture that `html` shows as cid:… */
  files?: { filename: string; type: string; content: ArrayBuffer; contentId?: string }[]
}

/** `messageId`: what Cloudflare calls the mail, in its Message-ID and in its events (lib/mail/events.ts). */
export type Sent = { status: "sent" | "failed" | "unknown"; error: string | null; messageId: string | null }

type SendError = Error & { code?: string }

const post = async (url: string, message: { attachments?: { content: ArrayBuffer }[] }): Promise<{ messageId: string }> => {
  const body = { ...message, ...(message.attachments ? { attachments: message.attachments.map((a) => ({ ...a, content: Buffer.from(a.content).toString("base64") })) } : {}) }
  const res = await fetch(url, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) })
  const answer = (await res.json()) as { messageId: string; code?: string; message?: string }
  if (!res.ok) throw Object.assign(new Error(answer.message), { code: answer.code })
  return answer
}

/** Sends a mail. `failed`: Cloudflare refused it. `unknown`: no clear answer, so it may have gone out. */
export const sendMail = async (mail: Mail): Promise<Sent> => {
  const message = {
    from: mail.from,
    to: mail.to,
    ...(mail.cc?.length ? { cc: mail.cc } : {}),
    ...(mail.bcc?.length ? { bcc: mail.bcc } : {}),
    ...(mail.replyTo ? { replyTo: mail.replyTo } : {}),
    subject: mail.subject,
    text: mail.text,
    html: mail.html,
    ...(mail.headers ? { headers: mail.headers } : {}),
    ...(mail.files?.length ? { attachments: mail.files.map((f) => ({ ...f, disposition: f.contentId ? ("inline" as const) : ("attachment" as const) })) } : {}),
  }
  const standIn = env.MAIL_API_URL as string | undefined
  // Not a top import: Void also loads the auth config, and with it this file, in Node.
  const binding = standIn ? null : ((await import("cloudflare:workers")).env as { SEND_EMAIL?: { send(m: typeof message): Promise<{ messageId: string }> } }).SEND_EMAIL
  if (!standIn && !binding) return { status: "failed", error: "The SEND_EMAIL binding is missing", messageId: null }
  try {
    const { messageId } = standIn ? await post(standIn, message) : await binding!.send(message)
    return { status: "sent", error: null, messageId: messageIdOf(messageId) }
  } catch (e) {
    const { code, message: reason } = e as SendError
    if (code === "E_RECIPIENT_SUPPRESSED") return { status: "failed", error: "Cloudflare holds mail to this address, or one in Cc or Bcc, back after a bounce or complaint. Take it off the suppression list in the Cloudflare dashboard, then send again.", messageId: null }
    // A TypeError is about what we passed in. Anything else without a code says nothing about the mail.
    const refused = code ? code !== "E_INTERNAL_SERVER_ERROR" : e instanceof TypeError
    return { status: refused ? "failed" : "unknown", error: [code, reason].filter(Boolean).join(": ").slice(0, 500), messageId: null }
  }
}

const domainOf = (address: string) => address.split("@").at(-1)!.replace(/>$/, "").trim().toLowerCase()

/** The same domain, or one under the other: what DMARC calls relaxed alignment, without the public suffix list. */
const aligned = (a: string, b: string) => a !== "" && b !== "" && (a === b || (a.endsWith(`.${b}`) && b.includes(".")) || (b.endsWith(`.${a}`) && a.includes(".")))

/**
 * An Authentication-Results value (RFC 8601) in its parts, without comments.
 * Null when quotes or brackets don't add up. The sender's own address is in
 * there, and may hold quoted semicolons, so a split on ";" won't do.
 */
const partsOf = (value: string): string[] | null => {
  const parts = [""]
  let quoted = false
  let depth = 0
  for (let i = 0; i < value.length; i++) {
    const c = value[i]!
    if (c === "\\" && (quoted || depth)) {
      i++
      continue
    }
    if (c === '"' && !depth) quoted = !quoted
    if (!quoted) {
      if (c === "(") depth++
      if (c === ")" && --depth < 0) return null
      if (depth || c === ")") continue
      if (c === ";") {
        parts.push("")
        continue
      }
    }
    // What is quoted stays one word, that matches nothing below.
    parts[parts.length - 1] += quoted && /[\s=]/.test(c) ? "_" : c
  }
  return quoted || depth ? null : parts.map((p) => p.trim())
}

/**
 * Whether the From address's own domain vouches for the mail. Cloudflare puts
 * its verdict on top of the mail as the first Authentication-Results header.
 * Only that one counts: anyone can write another one further down.
 */
export const isAuthentic = (mail: Pick<ParsedEmail, "headers" | "from">): boolean => {
  const from = domainOf(mail.from?.address ?? "")
  const first = mail.headers.find((h) => h.key.toLowerCase() === "authentication-results")
  const [server, ...results] = partsOf(first?.value ?? "") ?? []
  if (server?.split(/\s/)[0]?.toLowerCase() !== "mx.cloudflare.net" || !from) return false
  // The domain's own policy decides when it has one.
  const dmarc = results.map((r) => /^dmarc=(\w+)/i.exec(r)?.[1]?.toLowerCase()).find((v) => v)
  if (dmarc && dmarc !== "pass" && dmarc !== "none") return false
  return results.some((result) => {
    const [verdict, ...properties] = result.split(/\s+/)
    const [method, outcome] = verdict!.toLowerCase().split("=")
    if (outcome !== "pass") return false
    const property = (name: string) => properties.find((p) => p.toLowerCase().startsWith(`${name}=`))?.slice(name.length + 1) ?? ""
    if (method === "dmarc") return !property("header.from") || domainOf(property("header.from")) === from
    // A domain without a DMARC policy: the same check, done here.
    if (method === "dkim") return aligned(domainOf(property("header.d") || property("header.i")), from)
    return method === "spf" && aligned(domainOf(property("smtp.mailfrom")), from)
  })
}
