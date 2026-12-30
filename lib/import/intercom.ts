// Intercom's REST API, version 2.19.
// https://developers.intercom.com/docs/references/rest-api/api.intercom.io/conversations
import { getter, seconds, typeOr, type SourceApi, type SourceMessage } from "./source.ts"

interface Author {
  type: string
  name?: string | null
  email?: string | null
}
interface Attachment {
  name?: string
  url?: string
  content_type?: string
}
interface Conversation {
  id: string
  title?: string | null
  state: "open" | "closed" | "snoozed"
  created_at: number
  updated_at: number
  snoozed_until?: number | null
  source?: { id: string; subject?: string | null; body?: string | null; author: Author; attachments?: Attachment[] }
  contacts?: { contacts?: { id: string }[] }
  conversation_parts?: { conversation_parts: { id: string; part_type: string; body?: string | null; created_at: number; author: Author; attachments?: Attachment[] | null }[] }
}

const partsPerPage = 100
const isContact = (author: Author) => ["user", "lead", "contact"].includes(author.type)
const files = (list: Attachment[] | null | undefined) => (list ?? []).filter((a) => a.url).map((a) => ({ url: a.url!, filename: a.name || "attachment", contentType: typeOr(a.content_type) }))
const tagless = (html: string | null | undefined) => html?.replace(/<[^>]+>/g, "").trim() || null

export const intercom = (config: { url: string; token: string }): SourceApi => {
  const get = getter(config.url, { authorization: `Bearer ${config.token}`, "intercom-version": "2.19" })
  return {
    page: async (cursor) => {
      const list = await get<{ conversations: Conversation[]; pages?: { next?: { starting_after?: string } | null } }>(`/conversations?per_page=20${cursor ? `&starting_after=${encodeURIComponent(cursor)}` : ""}`)
      return {
        next: list?.pages?.next?.starting_after ?? null,
        conversations: (list?.conversations ?? []).map((item) => ({
          id: item.id,
          updatedAt: seconds(item.updated_at),
          load: async () => {
            const messages: SourceMessage[] = []
            let full: Conversation | null = null
            for (let page = 1; ; page++) {
              const c = await get<Conversation>(`/conversations/${encodeURIComponent(item.id)}?page=${page}&per_page=${partsPerPage}`)
              if (!c) return null
              if (!full) {
                full = c
                if (c.source) {
                  const { author } = c.source
                  messages.push({ id: `${c.id}:source`, direction: isContact(author) ? "in" : "out", name: author.name ?? null, email: author.email ?? null, html: c.source.body ?? null, text: null, at: seconds(c.created_at), files: files(c.source.attachments) })
                }
              }
              const parts = c.conversation_parts?.conversation_parts ?? []
              for (const p of parts) {
                // The rest is what happened (assigned, closed), some with a reply in it.
                if (!p.body && !p.attachments?.length) continue
                messages.push({ id: `${c.id}:${p.id}`, direction: /note/.test(p.part_type) ? "note" : isContact(p.author) ? "in" : "out", name: p.author.name ?? null, email: p.author.email ?? null, html: p.body ?? null, text: null, at: seconds(p.created_at), files: files(p.attachments) })
              }
              if (parts.length < partsPerPage) break
            }
            // Who it is with: the first contact who wrote, else the one it was sent to.
            let contact = messages.find((m) => m.direction === "in" && m.email) as { email: string | null; name: string | null } | undefined
            const id = full.contacts?.contacts?.[0]?.id
            if (!contact && id) contact = (await get<{ email: string | null; name: string | null }>(`/contacts/${encodeURIComponent(id)}`)) ?? undefined
            return {
              subject: tagless(full.title) ?? tagless(full.source?.subject),
              status: full.state,
              snoozedUntil: full.snoozed_until ? seconds(full.snoozed_until) : null,
              contact: { email: contact?.email ?? null, name: contact?.name ?? null },
              messages,
            }
          },
        })),
      }
    },
  }
}
