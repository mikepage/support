// A mailbox's signature: plain text, or HTML with a picture and links. No
// server imports: the page that edits it shows it too.
import { htmlToText } from "./mail/format.ts"

export const isHtml = (value: string) => /<[a-z][^>]*>/i.test(value)

/**
 * Without what has no place in a mail: scripts, forms, and the page around a
 * copied signature. It only tidies up: what shows it in the app
 * (src/components/MailBody.tsx) is a frame that can't run anything.
 */
export const tidy = (html: string) =>
  html
    .replace(/<!--[^]*?-->|<!doctype[^>]*>/gi, "")
    .replace(/<(head|script|style|title|iframe|object|form|svg)\b[^]*?<\/\1\s*>/gi, "")
    .replace(/<\/?(html|head|body|meta|link|base|script|style|iframe|object|embed|form|input|button)\b[^>]*>/gi, "")
    .replace(/\s(on[a-z]+|class|id)\s*=\s*("[^"]*"|'[^']*'|[^\s>]+)/gi, "")
    .replace(/\shref\s*=\s*(["']?)\s*(javascript|data|vbscript):[^"'\s>]*\1/gi, "")
    .trim()

/** Both ways a mail carries it, or what is wrong with it. */
export const readSignature = (value: string): { signature: string; signatureHtml: string } | { problem: string } => {
  if (!isHtml(value)) return value.length > 2000 ? { problem: "Use at most 2,000 characters" } : { signature: value.trim(), signatureHtml: "" }
  const signatureHtml = tidy(value)
  // Mail programs don't show pictures that are inside the HTML itself.
  for (const [, , src] of signatureHtml.matchAll(/<img\b[^>]*?\ssrc\s*=\s*(["']?)([^"'\s>]*)/gi)) if (!/^https:\/\//i.test(src!)) return { problem: "Every picture needs a web address that starts with https://" }
  const signature = htmlToText(signatureHtml)
  // The plain text version of the mail ends with it.
  if (!signature) return { problem: "Put some text in the signature too, such as your name" }
  return { signature, signatureHtml }
}

/** What to paste: the HTML of a signature copied from a mail program, or null for plain text and for HTML code. */
export const pastedSignature = (html: string, text: string) => (html && !isHtml(text) && /<(img|a|table|b|strong|font)\b|style=/i.test(html) ? tidy(html) : null)
