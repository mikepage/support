// The icon of a sender's website, next to their name. Our server fetches it and
// keeps it: a colleague's browser never talks to a stranger's website.
//
// Anyone can mail us from any domain, so: only the site of someone we have
// written to (else a visit would tell a spammer that their mail was opened),
// only as lib/website.ts allows, and only what is a picture by its first bytes. SVG can hold a script, so it isn't.
import { and, db, eq, sql } from "void/db"
import { storage } from "void/storage"
import { messages } from "../db/schema.ts"
import type { Caller } from "./roles.ts"
import { companyDomain } from "./sender-domain.ts"
import { type Fetch, frontPage, get, read } from "./website.ts"

const month = 30 * 24 * 60 * 60 * 1000
const largestIcon = 100 * 1024
const keyOf = (domain: string) => `site-icons/${domain}`

/** What a picture is, by its first bytes. */
export const pictureType = (bytes: Uint8Array) => {
  const starts = (...start: number[]) => start.every((b, i) => bytes[i] === b)
  if (starts(0x89, 0x50, 0x4e, 0x47)) return "image/png"
  if (starts(0xff, 0xd8, 0xff)) return "image/jpeg"
  if (starts(0x47, 0x49, 0x46, 0x38)) return "image/gif"
  if (starts(0x00, 0x00, 0x01, 0x00)) return "image/x-icon"
  if (starts(0x52, 0x49, 0x46, 0x46) && String.fromCharCode(...bytes.slice(8, 12)) === "WEBP") return "image/webp"
  return null
}

/** The icons a page names, the large one for phones first, and then the usual place. */
export const iconsIn = (html: string, page: URL) => {
  const found = [...html.matchAll(/<link\b[^>]*>/gi)].flatMap(([tag]) => {
    const of = (name: string) => new RegExp(`\\s${name}\\s*=\\s*(?:"([^"]*)"|'([^']*)'|([^\\s>]+))`, "i").exec(tag)?.slice(1).find((x) => x !== undefined)
    const rel = of("rel")?.toLowerCase() ?? ""
    const href = of("href")?.replaceAll("&amp;", "&")
    return href && /(?:^|\s)(?:apple-touch-)?icon(?:-precomposed)?(?:\s|$)/.test(rel) && !/\.svg(?:$|\?)/i.test(href) && URL.canParse(href, page) ? [{ url: new URL(href, page), large: rel.includes("apple") }] : []
  })
  return [...found.filter((x) => x.large), ...found.filter((x) => !x.large)].slice(0, 2).map((x) => x.url).concat(new URL("/favicon.ico", page))
}

export const findIcon = async (domain: string, ask: Fetch = fetch) => {
  const signal = AbortSignal.timeout(6000)
  const page = await frontPage(domain, ask, signal)
  if (!page) return null
  for (const url of iconsIn(page.html, page.url)) {
    const icon = await get(url, ask, signal).catch(() => null)
    const bytes = icon && (await read(icon.res, largestIcon, true).catch(() => null))
    const type = bytes && pictureType(bytes)
    if (type) return { bytes, type }
  }
  return null
}

/** Null when there is none, or not yet. The caller has passed the role check. */
export const siteIcon = async (_: Caller, given: string, ask: Fetch = fetch) => {
  const domain = companyDomain(`x@${given}`)
  if (!domain) return null
  const kept = await storage.get(keyOf(domain))
  if (kept && Date.now() - kept.uploaded.getTime() < month) return kept.size ? { bytes: await kept.arrayBuffer(), type: kept.httpMetadata?.contentType ?? "" } : null
  const [written] = await db
    .select({ id: messages.id })
    .from(messages)
    .where(and(eq(messages.direction, "out"), sql`substr(lower(${messages.toEmail}), instr(${messages.toEmail}, '@') + 1) = ${domain}`))
    .limit(1)
  if (!written) return null
  const icon = await findIcon(domain, ask)
  // Also that there is none, so it isn't asked for again each time.
  await storage.put(keyOf(domain), icon?.bytes ?? new Uint8Array(), { httpMetadata: { contentType: icon?.type ?? "application/octet-stream" } })
  return icon && { bytes: icon.bytes.buffer as ArrayBuffer, type: icon.type }
}
