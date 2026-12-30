// What someone should look at: a note that names them, a conversation they
// were given, an answer in one of theirs. Shown behind the bell, and mailed
// when it stays unread. Everyone sees and changes only their own.
import { and, db, desc, eq, gte, inArray, isNull, lte, ne, sql } from "void/db"
import { env } from "void/env"
import type * as z from "zod"
import { contacts, conversations, messages, notifications, preferences } from "../db/schema.ts"
import { teammates } from "./conversations.ts"
import { sendMail } from "./mail/cloudflare.ts"
import { textToHtml } from "./mail/format.ts"
import { mentionedIn } from "./mentions.ts"
import type { Caller } from "./roles.ts"
import type { NotificationsInput } from "./schemas.ts"

type Kind = (typeof notifications.$inferSelect)["kind"]

const minute = 60_000
/** How long something may stay unread before it is mailed. */
export const mailAfter = 10 * minute
/** Older is no news. It also keeps the first run after a stop from mailing everything. */
const mailUntil = 24 * 60 * minute

/** `actorId`: who did it, null for a rule or the customer. Nobody hears of what they did themselves. */
const notify = async (q: { userIds: string[]; conversationId: string; kind: Kind; actorId: string | null }) => {
  const createdAt = new Date()
  for (const userId of q.userIds) {
    if (userId === q.actorId) continue
    // The same thing again while it is unread: one line, and one mail.
    const again =
      q.kind === "mention"
        ? []
        : await db
            .update(notifications)
            .set({ createdAt, actorId: q.actorId })
            .where(and(eq(notifications.userId, userId), eq(notifications.conversationId, q.conversationId), eq(notifications.kind, q.kind), isNull(notifications.readAt)))
            .returning({ id: notifications.id })
    if (!again.length) await db.insert(notifications).values({ userId, conversationId: q.conversationId, kind: q.kind, actorId: q.actorId, createdAt })
  }
}

/** The mail, note or change itself is in: failing now would only make someone do it twice. */
const quietly = async (work: () => Promise<void>) => {
  try {
    await work()
  } catch (error) {
    console.error(JSON.stringify({ type: "notify-failed", error: (error as Error).message }))
  }
}

export const notifyMentions = (conversationId: string, text: string, actorId: string | null) =>
  quietly(async () => {
    if (text.includes("@")) await notify({ userIds: mentionedIn(text, await teammates()), conversationId, kind: "mention", actorId })
  })

export const notifyAssigned = (conversationId: string, userId: string, actorId: string | null) => quietly(() => notify({ userIds: [userId], conversationId, kind: "assigned", actorId }))

/** An answer came in: for whoever the conversation is with. Not an out-of-office mail or other machine's, nor spam. */
export const notifyAnswer = (conversationId: string, messageId: string) =>
  quietly(async () => {
    const [row] = await db
      .select({ assigneeId: conversations.assigneeId })
      .from(messages)
      .innerJoin(conversations, eq(conversations.id, messages.conversationId))
      .where(and(eq(messages.id, messageId), eq(messages.automatic, false), ne(conversations.status, "spam")))
    if (row?.assigneeId) await notify({ userIds: [row.assigneeId], conversationId, kind: "answer", actorId: null })
  })

/** The latest 20, how many are unread, and whether the caller gets mail about them. */
export const listNotifications = async (m: Caller) => {
  const mine = eq(notifications.userId, m.userId)
  const [items, unread, [chosen], people] = await Promise.all([
    db
      .select({ id: notifications.id, kind: notifications.kind, actorId: notifications.actorId, at: notifications.createdAt, readAt: notifications.readAt, conversationId: notifications.conversationId, subject: conversations.subject, name: contacts.name, email: contacts.email })
      .from(notifications)
      .innerJoin(conversations, eq(conversations.id, notifications.conversationId))
      .innerJoin(contacts, eq(contacts.id, conversations.contactId))
      .where(mine)
      .orderBy(desc(notifications.createdAt), desc(notifications.id))
      .limit(20),
    db.$count(notifications, and(mine, isNull(notifications.readAt))),
    db.select({ mail: preferences.mail }).from(preferences).where(eq(preferences.userId, m.userId)),
    db.all<{ id: string; name: string }>(sql`SELECT id, name FROM user`),
  ])
  return {
    unread,
    mail: chosen?.mail ?? true,
    items: items.map((n) => ({
      id: n.id,
      kind: n.kind,
      /** Null: a rule, or someone who left. */
      who: n.kind === "answer" ? (n.name ?? n.email) : (people.find((p) => p.id === n.actorId)?.name ?? null),
      subject: n.subject,
      href: `/inbox/${n.conversationId}`,
      unread: n.readAt === null,
      at: n.at.getTime(),
    })),
  }
}

/** Marks the caller's own as read, all or those of one conversation, and turns the mail on or off. */
export const changeNotifications = async (m: Caller, input: z.output<typeof NotificationsInput>) => {
  if (input.read) {
    await db
      .update(notifications)
      .set({ readAt: new Date() })
      .where(and(eq(notifications.userId, m.userId), isNull(notifications.readAt), input.read === true ? undefined : eq(notifications.conversationId, input.read)))
  }
  if (input.mail !== undefined) await db.insert(preferences).values({ userId: m.userId, mail: input.mail }).onConflictDoUpdate({ target: preferences.userId, set: { mail: input.mail } })
}

/**
 * One mail per person with what they haven't read for ten minutes. It says
 * who did what and links to it, and nothing a customer wrote: anyone can mail
 * us a subject, and it would come to a colleague in our name.
 */
export const mailUnread = async (now: Date) => {
  const waiting = await db
    .select()
    .from(notifications)
    .where(and(isNull(notifications.readAt), isNull(notifications.mailedAt), lte(notifications.createdAt, new Date(now.getTime() - mailAfter)), gte(notifications.createdAt, new Date(now.getTime() - mailUntil))))
    .orderBy(notifications.createdAt)
    .limit(500)
  if (!waiting.length) return
  const people = await db.all<{ id: string; name: string; email: string; role: string | null }>(sql`SELECT id, name, email, role FROM user`)
  const off = new Set((await db.select({ userId: preferences.userId }).from(preferences).where(eq(preferences.mail, false))).map((p) => p.userId))

  for (const person of people) {
    const theirs = waiting.filter((n) => n.userId === person.id)
    if (!theirs.length || off.has(person.id) || !person.role || person.role === "viewer") continue
    // Claimed first: a cron can come twice. A mail that fails isn't tried again, the bell still has it.
    const claimed = (
      await Promise.all(
        Array.from({ length: Math.ceil(theirs.length / 50) }, (_, i) =>
          db
            .update(notifications)
            .set({ mailedAt: now })
            .where(and(inArray(notifications.id, theirs.slice(i * 50, i * 50 + 50).map((n) => n.id)), isNull(notifications.mailedAt), isNull(notifications.readAt)))
            .returning(),
        ),
      )
    ).flat()
    if (!claimed.length) continue
    const lines = claimed.map((n) => {
      const who = people.find((p) => p.id === n.actorId)?.name ?? "A rule"
      const what = { mention: `${who} named you in a note`, assigned: `${who} gave you a conversation`, answer: "There is a new mail in a conversation of yours" }[n.kind]
      return `${what}:\n${new URL(`/inbox/${n.conversationId}`, env.APP_URL as string).href}`
    })
    const text = [`Hi ${person.name},`, ...lines, "You can turn these mails off behind the bell in the support inbox."].join("\n\n")
    const sent = await sendMail({
      from: { email: env.MAIL_FROM as string, name: "Support inbox" },
      to: person.email,
      subject: claimed.length === 1 ? "Something for you in the support inbox" : `${claimed.length} things for you in the support inbox`,
      text,
      html: textToHtml(text),
      // Or an out-of-office answer to it becomes a conversation.
      headers: { "Auto-Submitted": "auto-generated", "X-Auto-Response-Suppress": "All" },
    })
    if (sent.status !== "sent") console.error(JSON.stringify({ type: "notification-mail-failed", error: sent.error }))
  }
}
