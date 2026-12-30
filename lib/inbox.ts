// What /inbox and /inbox/:id both load: the list next to the conversation.
import { access } from "./access.ts"
import { companyName } from "./companies.ts"
import { countConversations, countSaved, listConversations, listTags, teammates } from "./conversations.ts"
import { listMailboxes } from "./mailboxes.ts"
import type { Caller } from "./roles.ts"
import { ConversationList } from "./schemas.ts"
import { listViews } from "./views.ts"

/** The list's state is the URL's: ?view=, ?saved= (a shared view), ?mailbox=, ?tag=, ?company=, ?q= and ?cursor=, so it can be linked and works without JavaScript. */
export const loadInbox = async (c: { req: { query(name: string): string | undefined } }, m: Caller) => {
  const given = (name: string) => c.req.query(name) || undefined
  const parsed = ConversationList.safeParse({ view: given("view"), mailbox: given("mailbox"), tag: given("tag"), company: given("company"), q: given("q"), cursor: given("cursor") })
  const query = parsed.success ? parsed.data : ConversationList.parse({})
  const views = await listViews(m)
  const company = query.company ? await companyName(m, query.company) : null
  // Deleted since: everything, rather than nothing.
  if (!company) delete query.company
  const saved = views.find((v) => v.id === given("saved"))
  const [page, counts, open, mailboxes, tags, people] = await Promise.all([listConversations(m, query, saved), countConversations(m, query, saved), countSaved(m, views), listMailboxes(m), listTags(), teammates()])
  return {
    view: query.view,
    /** The shared view that is chosen (lib/views.ts), and all of them with what is open in each. */
    saved: saved?.id ?? null,
    savedViews: views.map((v, i) => ({ id: v.id, name: v.name, hours: v.hours, open: open.each[i]! })),
    openInAll: open.all,
    mailbox: query.mailbox ?? null,
    tag: query.tag ?? null,
    /** Only the mail of its people. */
    company: query.company && company ? { id: query.company, name: company } : null,
    tags,
    /** Who can be given a conversation. */
    people,
    q: query.q ?? "",
    cursor: query.cursor ?? null,
    nextCursor: page.nextCursor,
    conversations: page.items,
    counts,
    mailboxes: mailboxes.map((b) => ({ id: b.id, name: b.name, address: b.address })),
    can: { write: access.can(m.role, { conversation: ["create", "update"] }), manage: access.can(m.role, { mailbox: ["manage"], view: ["manage"] }) },
  }
}
export type Inbox = Awaited<ReturnType<typeof loadInbox>>
