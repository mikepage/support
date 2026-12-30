// Mail bodies as text and HTML. No imports: the pages use it too.
//
// From EmailFlare (https://github.com/0xdps/emailflare), Elastic License 2.0:
// lib/mail/LICENSE.emailflare. Changed: quotes in Dutch and German are
// recognised, and textToHtml keeps line breaks itself.

const entities: Record<string, string> = { amp: "&", lt: "<", gt: ">", quot: '"', apos: "'", nbsp: " ", zwnj: "", hellip: "…", ndash: "–", mdash: "—", euro: "€" }

/** Best-effort plain text from an HTML body, for previews and search. Never show it as HTML. */
export const htmlToText = (html: string | null | undefined): string =>
  (html ?? "")
    .replace(/<(head|style|script|title)\b[\s\S]*?<\/\1>/gi, "")
    .replace(/<!--[\s\S]*?-->/g, "")
    .replace(/<(br|\/p|\/div|\/tr|\/li|\/h[1-6]|\/table)\b[^>]*>/gi, "\n")
    .replace(/<\/t[dh]>/gi, " ")
    .replace(/<[^>]+>/g, "")
    .replace(/&(#x?[0-9a-f]+|[a-z]+);/gi, (match, entity: string) => {
      if (!entity.startsWith("#")) return entities[entity.toLowerCase()] ?? match
      const code = entity[1]!.toLowerCase() === "x" ? parseInt(entity.slice(2), 16) : parseInt(entity.slice(1), 10)
      return Number.isFinite(code) && code > 0 && code <= 0x10ffff ? String.fromCodePoint(code) : ""
    })
    .replace(/[ \t\u00a0]+/g, " ")
    .replace(/ ?\n ?/g, "\n")
    .replace(/\n{3,}/g, "\n\n")
    .trim()

/** Escaped HTML for a plain-text body, with links and line breaks. */
export const textToHtml = (text: string): string =>
  text
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/\bhttps?:\/\/[^\s<]+/g, (url) => {
      const trailing = /(?:[.,;:!?)\]]|&quot;|&gt;)+$/.exec(url)?.[0] ?? ""
      const href = trailing ? url.slice(0, -trailing.length) : url
      return `<a href="${href}" rel="noopener noreferrer">${href}</a>${trailing}`
    })
    .replace(/\r?\n/g, "<br>\n")

const quoteStart = /^(?:On\s.+wrote|Op\s.+schreef.*|Am\s.+schrieb.*):\s*$/m

/** A plain-text mail split into what is new and the earlier mail quoted under it. */
export const splitQuote = (body: string): { content: string; quote: string | null } => {
  const head = quoteStart.exec(body)
  const lines = body.split("\n")
  const angle = lines.findIndex((line) => line.startsWith(">"))
  const at = head && head.index > 0 ? head.index : angle > 0 ? lines.slice(0, angle).join("\n").length : -1
  const content = at > 0 ? body.slice(0, at).trim() : ""
  return content ? { content, quote: body.slice(at).trim() } : { content: body.trim(), quote: null }
}

/** One line for the list, without quoted mail. */
export const previewOf = (text: string, max = 140) => {
  const line = splitQuote(text.slice(0, 5000)).content.replace(/\s+/g, " ").trim()
  return line.length > max ? `${line.slice(0, max)}…` : line
}

/** What someone typed, without the signature that went below it. */
export const withoutSignature = (text: string, signature: string) => {
  const end = signature.trim()
  return end && text.endsWith(`\n\n${end}`) ? text.slice(0, -end.length).trim() : text
}
