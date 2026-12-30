// Zendesk's Support API, with an admin's API token: the ticket export is for
// admins. https://developer.zendesk.com/api-reference/ticketing/ticket-management/incremental_exports/
import { getter, typeOr, type SourceApi, type SourceMessage } from "./source.ts"

interface Ticket {
  id: number
  subject?: string | null
  status: string
  requester_id: number
  updated_at: string
}
interface Person {
  id: number
  name?: string | null
  email?: string | null
  role?: string
}
interface Comment {
  id: number
  author_id: number
  public: boolean
  html_body?: string | null
  plain_body?: string | null
  created_at: string
  attachments?: { content_url: string; file_name?: string; content_type?: string }[]
}

const perPage = 100

export const zendesk = (config: { url: string; email: string; token: string }): SourceApi => {
  const headers = { authorization: `Basic ${btoa(`${config.email}/token:${config.token}`)}` }
  const get = getter(config.url, headers)
  return {
    page: async (cursor) => {
      const list = await get<{ tickets: Ticket[]; after_cursor: string | null; end_of_stream: boolean }>(
        `/api/v2/incremental/tickets/cursor?exclude_deleted=true&per_page=50&${cursor ? `cursor=${encodeURIComponent(cursor)}` : "start_time=0"}`,
      )
      return {
        next: list && !list.end_of_stream ? list.after_cursor : null,
        conversations: (list?.tickets ?? [])
          .filter((t) => t.status !== "deleted")
          .map((t) => ({
            id: String(t.id),
            updatedAt: new Date(t.updated_at),
            load: async () => {
              const comments: Comment[] = []
              const people = new Map<number, Person>()
              for (let page = 1; ; page++) {
                const part = await get<{ comments: Comment[]; users?: Person[] }>(`/api/v2/tickets/${t.id}/comments?include=users&per_page=${perPage}&page=${page}`)
                if (!part) return null
                comments.push(...part.comments)
                for (const user of part.users ?? []) people.set(user.id, user)
                if (part.comments.length < perPage) break
              }
              if (!people.has(t.requester_id)) {
                const found = await get<{ user: Person }>(`/api/v2/users/${t.requester_id}`)
                if (found) people.set(t.requester_id, found.user)
              }
              const requester = people.get(t.requester_id)
              const messages = comments.map((c): SourceMessage => {
                const author = people.get(c.author_id)
                const customer = c.author_id === t.requester_id || author?.role === "end-user"
                return {
                  id: String(c.id),
                  direction: !c.public ? "note" : customer ? "in" : "out",
                  name: author?.name ?? null,
                  email: author?.email ?? null,
                  html: c.html_body ?? null,
                  text: c.plain_body ?? null,
                  at: new Date(c.created_at),
                  files: (c.attachments ?? []).map((a) => ({
                    url: a.content_url,
                    filename: a.file_name || "attachment",
                    contentType: typeOr(a.content_type),
                    // A file can be on someone else's host: the token stays home.
                    ...(new URL(a.content_url).origin === new URL(config.url).origin ? { headers } : {}),
                  })),
                }
              })
              return {
                subject: t.subject ?? null,
                status: ["solved", "closed"].includes(t.status) ? ("closed" as const) : ("open" as const),
                snoozedUntil: null,
                contact: { email: requester?.email ?? null, name: requester?.name ?? null },
                messages,
              }
            },
          })),
      }
    },
  }
}
