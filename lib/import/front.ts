// Front's Core API. https://dev.frontapp.com/reference/list-conversations
import { getter, seconds, typeOr, type SourceApi, type SourceMessage } from "./source.ts"

interface Page<T> {
  _results: T[]
  _pagination?: { next?: string | null }
}
interface Teammate {
  email?: string | null
  first_name?: string | null
  last_name?: string | null
}
interface Attachment {
  url: string
  filename?: string
  content_type?: string
}
interface Conversation {
  id: string
  subject?: string | null
  status: "assigned" | "unassigned" | "archived" | "deleted"
  recipient?: { handle?: string | null; name?: string | null } | null
  created_at: number
  updated_at?: number
}
interface Message {
  id: string
  is_inbound: boolean
  draft_mode?: string | null
  created_at: number
  body?: string | null
  text?: string | null
  author?: Teammate | null
  recipients?: { handle?: string; name?: string | null; role: string }[]
  attachments?: Attachment[]
}
interface Comment {
  id: string
  body: string
  posted_at: number
  author?: Teammate | null
  attachments?: Attachment[]
}

const nameOf = (t: Teammate | null | undefined) => [t?.first_name, t?.last_name].filter(Boolean).join(" ") || t?.email || null
const mail = (handle: string | null | undefined) => (handle?.includes("@") ? handle : null)

export const front = (config: { url: string; token: string }): SourceApi => {
  const headers = { authorization: `Bearer ${config.token}` }
  const get = getter(config.url, headers)
  const all = async <T>(path: string) => {
    const items: T[] = []
    for (let next: string | null | undefined = path; next; ) {
      const page: Page<T> | null = await get<Page<T>>(next)
      items.push(...(page?._results ?? []))
      next = page?._pagination?.next
    }
    return items
  }
  const files = (list: Attachment[] | undefined) =>
    (list ?? []).map((a) => ({
      url: a.url,
      filename: a.filename || "attachment",
      contentType: typeOr(a.content_type),
      // Front serves files from its API, some accounts from a host of their own under it.
      ...(/(^|\.)frontapp\.com$/.test(new URL(a.url).hostname) || new URL(a.url).origin === new URL(config.url).origin ? { headers } : {}),
    }))

  return {
    page: async (cursor) => {
      // The cursor is Front's link to the next page.
      const list = await get<Page<Conversation>>(cursor ?? "/conversations?limit=20")
      return {
        next: list?._pagination?.next ?? null,
        conversations: (list?._results ?? [])
          .filter((c) => c.status !== "deleted")
          .map((c) => ({
            id: c.id,
            updatedAt: seconds(c.updated_at ?? c.created_at),
            load: async () => {
              const id = encodeURIComponent(c.id)
              const received = (await all<Message>(`/conversations/${id}/messages?limit=100`)).filter((m) => !m.draft_mode)
              const comments = await all<Comment>(`/conversations/${id}/comments`)
              const messages = [
                ...received.map((m): SourceMessage => {
                  const from = m.recipients?.find((r) => r.role === "from")
                  return {
                    id: m.id,
                    direction: m.is_inbound ? "in" : "out",
                    name: m.is_inbound ? (from?.name ?? null) : (nameOf(m.author) ?? from?.name ?? null),
                    email: mail(from?.handle),
                    html: m.body ?? null,
                    text: m.text ?? null,
                    at: seconds(m.created_at),
                    files: files(m.attachments),
                  }
                }),
                ...comments.map((n): SourceMessage => ({ id: n.id, direction: "note", name: nameOf(n.author), email: null, html: null, text: n.body, at: seconds(n.posted_at), files: files(n.attachments) })),
              ].sort((a, b) => a.at.getTime() - b.at.getTime())
              const writer = messages.find((m) => m.direction === "in" && m.email)
              return {
                subject: c.subject ?? null,
                status: c.status === "archived" ? ("closed" as const) : ("open" as const),
                snoozedUntil: null,
                contact: { email: mail(c.recipient?.handle) ?? writer?.email ?? null, name: c.recipient?.name ?? writer?.name ?? null },
                messages,
              }
            },
          })),
      }
    },
  }
}
