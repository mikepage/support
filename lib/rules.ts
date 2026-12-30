// Rules: what the inbox does by itself, as in Intercom and Front. A received
// mail runs them from email/_default.ts, and crons/rules.ts runs
// the ones for mail nobody has answered in time.
import { and, asc, db, eq, gt, inArray, ne, sql, type SQL } from "void/db"
import type * as z from "zod"
import { contacts, conversations, mailboxes, messages, ruleRuns, rules, savedReplies } from "../db/schema.ts"
import { addTag, answeredAt, teammates } from "./conversations.ts"
import { notifyAssigned, notifyMentions } from "./notifications.ts"
import { notFound } from "./errors.ts"
import { sendAutomatic } from "./mail/outbound.ts"
import type { Caller } from "./roles.ts"
import { fillIn } from "./placeholders.ts"
import { fits, type Facts } from "./rule-match.ts"
import type { RuleAction, RuleInput, RuleUpdate } from "./schemas.ts"

type Rule = typeof rules.$inferSelect
type Problem = NonNullable<(typeof ruleRuns.$inferSelect)["problem"]>

export const listRules = async (_m: Caller) => {
  const all = await db.select().from(rules).orderBy(asc(rules.position), asc(rules.createdAt))
  const month = new Date(Date.now() - 30 * 24 * 60 * 60 * 1000)
  const runs = await db
    .select({ ruleId: ruleRuns.ruleId, count: sql<number>`count(*)`, last: sql<number>`max(${ruleRuns.at})`, problem: ruleRuns.problem })
    .from(ruleRuns)
    .where(gt(ruleRuns.at, month))
    .groupBy(ruleRuns.ruleId, ruleRuns.problem)
  return all.map(({ activeFrom, position: _p, createdAt: _c, ...rule }) => {
    const mine = runs.filter((r) => r.ruleId === rule.id).sort((a, b) => b.last - a.last)
    // Only when the last run went wrong: one that works again needs no attention.
    return { ...rule, on: activeFrom !== null, runs: mine.reduce((sum, r) => sum + r.count, 0), problem: mine[0]?.problem ?? null }
  })
}

const values = (input: z.output<typeof RuleInput>) => ({ ...input, hours: input.trigger === "waiting" ? input.hours! : null })

export const createRule = async (_m: Caller, input: z.output<typeof RuleInput>) => {
  const [end] = await db.select({ position: sql<number>`coalesce(max(${rules.position}), 0)` }).from(rules)
  await db.insert(rules).values({ ...values(input), position: end!.position + 1, activeFrom: new Date() })
}

export const updateRule = async (_m: Caller, { id, ...input }: z.output<typeof RuleUpdate>) => {
  // A changed rule starts afresh: it doesn't reach back to mail that waited under the old one.
  const changed = await db
    .update(rules)
    .set({ ...values(input), activeFrom: sql`CASE WHEN ${rules.activeFrom} IS NULL THEN NULL ELSE ${Date.now()} END` })
    .where(eq(rules.id, id))
    .returning({ id: rules.id })
  if (!changed.length) throw notFound("No such rule")
}

export const switchRule = async (_m: Caller, id: string, on: boolean) => {
  const changed = await db.update(rules).set({ activeFrom: on ? new Date() : null }).where(eq(rules.id, id)).returning({ id: rules.id })
  if (!changed.length) throw notFound("No such rule")
}

/** One place earlier. */
export const raiseRule = async (_m: Caller, id: string) => {
  const order = (await db.select({ id: rules.id }).from(rules).orderBy(asc(rules.position), asc(rules.createdAt))).map((r) => r.id)
  const at = order.indexOf(id)
  if (at < 0) throw notFound("No such rule")
  if (at === 0) return
  order.splice(at - 1, 0, ...order.splice(at, 1))
  const [first, ...rest] = order.map((rule, position) => db.update(rules).set({ position: position + 1 }).where(eq(rules.id, rule)))
  await db.batch([first!, ...rest])
}

export const deleteRule = async (_m: Caller, id: string) => {
  await db.batch([db.delete(ruleRuns).where(eq(ruleRuns.ruleId, id)), db.delete(rules).where(eq(rules.id, id))])
}

/** Received mails with all that rules look at. */
const load = async (where: SQL | undefined) => {
  const found = await db
    .select({
      message: messages,
      subject: conversations.subject,
      assigneeId: conversations.assigneeId,
      contact: contacts.email,
      name: contacts.name,
      mailbox: mailboxes.name,
      files: sql<number>`(SELECT count(*) FROM attachments a WHERE a.message_id = ${messages.id})`,
      tags: sql<string>`(SELECT json_group_array(t.tag) FROM conversation_tags t WHERE t.conversation_id = ${conversations.id})`,
    })
    .from(messages)
    .innerJoin(conversations, eq(conversations.id, messages.conversationId))
    .innerJoin(contacts, eq(contacts.id, conversations.contactId))
    .innerJoin(mailboxes, eq(mailboxes.id, messages.mailboxId))
    .where(where)
    .orderBy(asc(messages.createdAt), asc(messages.id))
  return found.map(({ message, ...r }) => ({
    id: message.id,
    conversationId: message.conversationId,
    assigneeId: r.assigneeId,
    contact: message.replyTo ?? message.fromEmail ?? r.contact,
    // Of that address: someone else may have written into the conversation.
    names: { customer: message.replyTo ? (message.replyTo === r.contact ? r.name : null) : message.fromName, me: r.mailbox },
    // Nobody to answer: a machine wrote it, or the sender may be forged and
    // the answer would reach someone who never wrote.
    answerable: !message.automatic && message.authentic === true,
    facts: { sender: [message.fromEmail, message.fromName, message.replyTo].filter((x): x is string => Boolean(x)), subject: r.subject, body: message.text, mailboxId: message.mailboxId, tags: JSON.parse(r.tags) as string[], files: r.files } satisfies Facts,
  }))
}
type Mail = Awaited<ReturnType<typeof load>>[number]

/** What went wrong, or null. */
const perform = async (rule: Rule, action: RuleAction, mail: Mail): Promise<Problem | null> => {
  const conversation = eq(conversations.id, mail.conversationId)
  switch (action.type) {
    case "assign": {
      if (!(await teammates()).some((u) => u.id === action.value)) return "PERSON_GONE"
      await db.update(conversations).set({ assigneeId: action.value }).where(conversation)
      if (mail.assigneeId !== action.value) await notifyAssigned(mail.conversationId, action.value, null)
      mail.assigneeId = action.value
      return null
    }
    case "share": {
      if (mail.assigneeId) return null
      const there = new Set((await teammates()).map((u) => u.id))
      const people = action.people.filter((id) => there.has(id))
      if (!people.length) return "PERSON_GONE"
      const busy = await db
        .select({ id: conversations.assigneeId, count: sql<number>`count(*)` })
        .from(conversations)
        .where(and(eq(conversations.status, "open"), inArray(conversations.assigneeId, people)))
        .groupBy(conversations.assigneeId)
      const load = (id: string) => busy.find((b) => b.id === id)?.count ?? 0
      const chosen = people.reduce((least, id) => (load(id) < load(least) ? id : least))
      // An answer just now made it someone's: that stands.
      const given = await db.update(conversations).set({ assigneeId: chosen }).where(and(conversation, sql`${conversations.assigneeId} IS NULL`)).returning({ id: conversations.id })
      if (given.length) await notifyAssigned(mail.conversationId, chosen, null)
      mail.assigneeId = chosen
      return null
    }
    case "tag":
      await addTag({ userId: "", role: "owner" }, mail.conversationId, action.value)
      mail.facts.tags.push(action.value)
      return null
    case "note":
      await db.insert(messages).values({ conversationId: mail.conversationId, mailboxId: mail.facts.mailboxId, direction: "note", authorName: rule.name, automatic: true, text: action.value })
      await notifyMentions(mail.conversationId, action.value, null)
      return null
    case "reply": {
      const [saved] = await db.select().from(savedReplies).where(eq(savedReplies.id, action.value)).limit(1)
      if (!saved) return "REPLY_GONE"
      if (!mail.answerable) return null
      const status = await sendAutomatic({ conversationId: mail.conversationId, to: mail.contact, text: fillIn(saved.body, mail.names), authorName: rule.name })
      return status === "failed" || status === "unknown" ? "NOT_SENT" : null
    }
    case "close":
      await db.update(conversations).set({ status: "closed", snoozedUntil: null }).where(conversation)
      return null
  }
}

/** Runs a rule on a mail that fits, unless it did before. */
const run = async (rule: Rule, mail: Mail, now: Date) => {
  const key = and(eq(ruleRuns.ruleId, rule.id), eq(ruleRuns.messageId, mail.id))
  // Claimed first: a cron can arrive twice, and nobody should get two answers.
  const claimed = await db.insert(ruleRuns).values({ ruleId: rule.id, messageId: mail.id, conversationId: mail.conversationId, at: now }).onConflictDoNothing().returning({ ruleId: ruleRuns.ruleId })
  if (!claimed.length) return
  let problem: Problem | null = null
  for (const action of rule.actions) {
    try {
      problem = (await perform(rule, action, mail)) ?? problem
    } catch (error) {
      console.error(JSON.stringify({ type: "rule-failed", rule: rule.id, action: action.type, error: (error as Error).message }))
      problem = "FAILED"
    }
  }
  if (problem) await db.update(ruleRuns).set({ problem }).where(key)
}

const active = (trigger: Rule["trigger"]) => db.select().from(rules).where(and(eq(rules.trigger, trigger), sql`${rules.activeFrom} IS NOT NULL`)).orderBy(asc(rules.position), asc(rules.createdAt))

/** For a mail that was just stored; spam is left alone. Never throws: the mail is in, and refusing it would only bring it back. */
export const runRules = async (messageId: string, trigger: "new" | "reply") => {
  try {
    const list = await active(trigger)
    if (!list.length) return
    const [mail] = await load(and(eq(messages.id, messageId), ne(conversations.status, "spam")))
    if (!mail) return
    const now = new Date()
    for (const rule of list) {
      if (!fits(rule, mail.facts, now)) continue
      await run(rule, mail, now)
      if (rule.last) return
    }
  } catch (error) {
    console.error(JSON.stringify({ type: "rules-failed", error: (error as Error).message }))
  }
}

/**
 * Open conversations where the customer has waited longer than a rule allows.
 * Counted from the first mail that isn't answered; a note or an automatic
 * answer is no answer. Once per wait, and `last` holds within one run.
 */
export const runWaitingRules = async (now: Date) => {
  const finished = new Set<string>()
  for (const rule of await active("waiting")) {
    const waiting = await load(
      and(
        eq(messages.direction, "in"),
        eq(messages.automatic, false),
        // An import brings years of old mail.
        sql`${messages.externalId} IS NULL`,
        sql`${messages.createdAt} >= ${rule.activeFrom!.getTime()} AND ${messages.createdAt} <= ${now.getTime() - rule.hours! * 3_600_000}`,
        sql`(${conversations.status} = 'open' OR (${conversations.status} = 'snoozed' AND ${conversations.snoozedUntil} <= ${now.getTime()}))`,
        sql`${messages.createdAt} > ${answeredAt}`,
        sql`NOT EXISTS (SELECT 1 FROM rule_runs r WHERE r.conversation_id = ${conversations.id} AND r.rule_id = ${rule.id} AND r.at > ${answeredAt})`,
      ),
    )
    const seen = new Set<string>()
    for (const mail of waiting) {
      if (seen.has(mail.conversationId) || finished.has(mail.conversationId)) continue
      seen.add(mail.conversationId)
      if (!fits(rule, mail.facts, now)) continue
      await run(rule, mail, now)
      if (rule.last) finished.add(mail.conversationId)
    }
  }
}
