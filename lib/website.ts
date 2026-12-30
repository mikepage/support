// Reading a stranger's website, for its icon (lib/site-icon.ts) and for what
// the company does (lib/company-info.ts). Anyone can mail us from any domain,
// so: only https on a public name, also after a redirect, and never much of it.
import { isPublicHost } from "./sender-domain.ts"

export type Fetch = (url: string, init: RequestInit) => Promise<Response>
const largestPage = 256 * 1024

const allowed = (url: URL) => url.protocol === "https:" && !url.port && !url.username && !url.password && isPublicHost(url.hostname)

/** At most `most` bytes; `whole`: nothing when there are more. */
export const read = async (res: Response, most: number, whole: boolean) => {
  const parts: Uint8Array[] = []
  let size = 0
  const reader = res.body?.getReader()
  while (reader) {
    const { done, value } = await reader.read()
    if (done) break
    parts.push(value)
    size += value.length
    if (size > most) {
      await reader.cancel()
      if (whole) return null
      break
    }
  }
  const bytes = new Uint8Array(size)
  let at = 0
  for (const part of parts) {
    bytes.set(part, at)
    at += part.length
  }
  return bytes
}

export const get = async (from: URL, ask: Fetch, signal: AbortSignal) => {
  let url = from
  for (let hop = 0; hop < 4 && allowed(url); hop++) {
    const res = await ask(url.href, { redirect: "manual", signal, headers: { "user-agent": "Mozilla/5.0 (compatible; site-icon)" } })
    const next = res.status >= 300 && res.status < 400 ? res.headers.get("location") : null
    if (next && URL.canParse(next, url)) {
      await res.body?.cancel()
      url = new URL(next, url)
      continue
    }
    if (res.ok) return { res, url }
    await res.body?.cancel()
    return null
  }
  return null
}

export const readPage = async (from: URL, ask: Fetch, signal: AbortSignal) => {
  const page = await get(from, ask, signal)
  return page && { url: page.url, html: new TextDecoder().decode((await read(page.res, largestPage, false))!) }
}

/** The front page of a domain, or of its www. Null when there is none, or no answer in time. */
export const frontPage = async (domain: string, ask: Fetch, signal: AbortSignal) => {
  for (const host of [domain, `www.${domain}`]) {
    const page = await readPage(new URL(`https://${host}/`), ask, signal).catch(() => null)
    if (page) return page
  }
  return null
}
