// Keeping the list short: blocking a sender, putting two conversations
// together, and one change to many. Spam itself is a status
// (lib/conversations.ts); lib/mail/inbound.ts files a blocked sender's mail.
import { and, db, eq, inArray, sql } from "void/db"
import type * as z from "zod"
import { contacts, conversations, conversationTags, merges, messages, notifications, ruleRuns, writers } from "../db/schema.ts"
import { canMerge, listTags, setStatuses, teammates } from "./conversations.ts"
import { accessError, notFound } from "./errors.ts"
import { notifyAssigned } from "./notifications.ts"
import type { Caller } from "./roles.ts"
import type { BulkInput } from "./schemas.ts"

/** Mail from this customer goes to Spam from now on, with this conversation; or no longer. */
export const blockSender = async (_m: Caller, id: string, blocked: boolean) => {
  const [c] = await db.select({ contactId: conversations.contactId, status: conversations.status }).from(conversations).where(eq(conversations.id, id))
  if (!c) throw notFound("No such conversation")
  await db.update(contacts).set({ spam: blocked }).where(eq(contacts.id, c.contactId))
  if (blocked || c.status === "spam") await setStatuses([id], { status: blocked ? "spam" : "open" })
}

/** Where a conversation went that was put into another one. */
export const mergedInto = async (id: string) => (await db.select({ id: merges.conversationId }).from(merges).where(eq(merges.id, id)))[0]?.id ?? null

/**
 * Moves everything of `from` into this conversation; `from` is gone then.
 * Only between two of the same customer in the same mailbox: an answer goes to
 * everyone who wrote in it. `note`: what the team reads about it in the thread.
 */
export const merge = async (m: Caller, id: string, from: string, note: (subject: string) => string) => {
  const both = await db.select().from(conversations).where(inArray(conversations.id, [id, from]))
  const [into, gone] = [both.find((c) => c.id === id), both.find((c) => c.id === from)]
  if (!into || !gone) throw notFound("No such conversation")
  if (into === gone || into.contactId !== gone.contactId || into.mailboxId !== gone.mailboxId || !canMerge(into) || !canMerge(gone)) throw accessError(400, "These conversations can't be merged.", "CANT_MERGE")

  const move = { conversationId: id }
  await db.batch([
    db.update(messages).set(move).where(eq(messages.conversationId, from)),
    db.update(notifications).set(move).where(eq(notifications.conversationId, from)),
    db.update(ruleRuns).set(move).where(eq(ruleRuns.conversationId, from)),
    db.update(merges).set(move).where(eq(merges.conversationId, from)),
    db
      .insert(conversationTags)
      .select(db.select({ conversationId: sql<string>`${id}`.as("conversation_id"), tag: conversationTags.tag }).from(conversationTags).where(eq(conversationTags.conversationId, from)))
      .onConflictDoNothing(),
    db.delete(conversationTags).where(eq(conversationTags.conversationId, from)),
    db.delete(writers).where(eq(writers.conversationId, from)),
    db
      .update(conversations)
      .set({
        unread: into.unread || gone.unread,
        assigneeId: into.assigneeId ?? gone.assigneeId,
        // Someone still waits for an answer in the other one.
        ...(gone.status === "open" ? { status: "open" as const, snoozedUntil: null } : {}),
        ...(gone.lastMessageAt > into.lastMessageAt ? { lastMessageAt: gone.lastMessageAt, preview: gone.preview } : {}),
      })
      .where(eq(conversations.id, id)),
    db.insert(merges).values({ id: from, conversationId: id, externalId: gone.externalId, externalUpdatedAt: gone.externalUpdatedAt, userId: m.userId }),
    db.insert(messages).values({ conversationId: id, mailboxId: into.mailboxId, direction: "note", authorId: m.userId, text: note(gone.subject) }),
    // Last. A mail on its way into it fails now; the sender's server brings it again, and then it is found here.
    db.delete(conversations).where(eq(conversations.id, from)),
  ])
}

/** One change to the conversations picked in the list. Those that are gone meanwhile are skipped. */
export const changeMany = async (m: Caller, { ids, change }: z.output<typeof BulkInput>) => {
  const picked = inArray(conversations.id, ids)
  switch (change.type) {
    case "status":
      await setStatuses(ids, { status: change.status })
      return
    case "unread":
      await db.update(conversations).set({ unread: change.unread }).where(picked)
      return
    case "tag": {
      const known = (await listTags()).find((other) => other.toLowerCase() === change.tag.toLowerCase())
      const there = await db.select({ conversationId: conversations.id }).from(conversations).where(picked)
      if (there.length) await db.insert(conversationTags).values(there.map((c) => ({ ...c, tag: known ?? change.tag }))).onConflictDoNothing()
      return
    }
    case "assign": {
      const { assigneeId } = change
      if (assigneeId && !(await teammates()).some((u) => u.id === assigneeId)) throw accessError(400, "That person can't be given a conversation.", "NOT_A_TEAMMATE")
      const given = await db.update(conversations).set({ assigneeId }).where(and(picked, sql`${conversations.assigneeId} IS NOT ${assigneeId}`)).returning({ id: conversations.id })
      if (assigneeId) for (const c of given) await notifyAssigned(c.id, assigneeId, m.userId)
    }
  }
}
