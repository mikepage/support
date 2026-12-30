// What a tool we import from gives: its conversations, a page at a time, in
// one shape. intercom.ts, front.ts and zendesk.ts each make one of these;
// index.ts stores it. They only read: every request is a GET.

export interface SourceFile {
  url: string
  filename: string
  contentType: string
  /** For the download, when the file is behind the tool's own sign-in. */
  headers?: Record<string, string>
}

export interface SourceMessage {
  id: string
  direction: "in" | "out" | "note"
  name: string | null
  email: string | null
  html: string | null
  text: string | null
  at: Date
  files: SourceFile[]
}

export interface SourceConversation {
  id: string
  updatedAt: Date
  /** The rest, fetched only when it changed since the last import. Null: gone. */
  load: () => Promise<{
    subject: string | null
    status: "open" | "snoozed" | "closed"
    snoozedUntil: Date | null
    contact: { email: string | null; name: string | null }
    messages: SourceMessage[]
  } | null>
}

export interface SourceApi {
  page: (cursor: string | null) => Promise<{ conversations: SourceConversation[]; next: string | null }>
}

/** The tool asks to slow down: the same page again after `seconds`. */
export class SlowDown extends Error {
  constructor(readonly seconds: number) {
    super(`Rate limited for ${seconds} seconds`)
  }
}

/** A GET with the tool's token, answering JSON. Null for a 404. The token only goes to the tool's own origin. */
export const getter = (origin: string, headers: Record<string, string>) => async <T>(path: string): Promise<T | null> => {
  const url = new URL(path, origin)
  if (url.origin !== new URL(origin).origin) throw new Error(`Refused to follow a link to ${url.origin}`)
  const res = await fetch(url, { headers: { accept: "application/json", ...headers }, signal: AbortSignal.timeout(30_000) })
  if (res.status === 404) return null
  if (res.status === 429) {
    const wait = Number(res.headers.get("retry-after"))
    throw new SlowDown(Number.isFinite(wait) && wait > 0 ? Math.min(Math.ceil(wait), 900) : 60)
  }
  if (!res.ok) throw new Error(`${url.hostname} answered ${res.status} on ${url.pathname}`)
  return (await res.json()) as T
}

/** A number of seconds since 1970, as Intercom and Front give them. */
export const seconds = (value: number) => new Date(Math.round(value * 1000))

export const typeOr = (type: string | null | undefined) => type || "application/octet-stream"
