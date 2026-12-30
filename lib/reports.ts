// The numbers on the Reports page: totals, never a single customer. Spam doesn't count. In plain
// SQL, since each is about a conversation's messages in order.
//
// An answer is a mail of ours after the customer's first one, that went out
// and didn't bounce. A note is not, nor what a rule sent or we forwarded, nor is the first mail of a conversation
// we started.
import { db, sql } from "void/db"
import type * as z from "zod"
import type { Caller } from "./roles.ts"
import type { ReportQuery } from "./schemas.ts"

const day = 24 * 60 * 60 * 1000

const isAnswer = sql`a.direction = 'out' AND a.forward_of IS NULL AND a.automatic = 0 AND a.status IN ('sent', 'complained')`
/** When the customer first wrote in conversation c; NULL when they never did. */
const firstMail = sql`(SELECT min(i.created_at) FROM messages i WHERE i.conversation_id = c.id AND i.direction = 'in')`
const lastMail = sql`(SELECT max(i.created_at) FROM messages i WHERE i.conversation_id = c.id AND i.direction = 'in')`

/** The middle of sorted numbers; the mean of the middle two for an even count. */
export const median = (sorted: number[]): number | null => {
  if (!sorted.length) return null
  const half = sorted.length >> 1
  return sorted.length % 2 ? sorted[half]! : (sorted[half - 1]! + sorted[half]!) / 2
}

export const getReport = async (_m: Caller, query: z.output<typeof ReportQuery>) => {
  const since = Date.now() - query.days * day
  const inMailbox = sql`c.status <> 'spam' AND ${query.mailbox ? sql`c.mailbox_id = ${query.mailbox}` : sql`1`}`
  // Sending an answer moves last_message_at, which has an index: a
  // conversation that was quiet since then has no answer to count.
  const active = sql`c.last_message_at >= ${since} AND ${inMailbox}`

  const [started, answers, firsts, waiting] = await Promise.all([
    db.all<{ n: number }>(sql`SELECT count(*) AS n FROM conversations c WHERE c.created_at >= ${since} AND ${inMailbox}`),
    db.all<{ n: number }>(sql`
      SELECT count(*) AS n FROM conversations c JOIN messages a ON a.conversation_id = c.id
      WHERE ${active} AND ${isAnswer} AND a.created_at >= ${since} AND a.created_at >= ${firstMail}`),
    // By when the answer went out, not when the mail came in: otherwise the
    // slowest answers would be missing. Imported conversations are left out.
    db.all<{ wait: number }>(sql`
      SELECT answered - asked AS wait FROM (
        SELECT f.asked, (SELECT min(a.created_at) FROM messages a WHERE a.conversation_id = f.id AND ${isAnswer} AND a.created_at >= f.asked) AS answered
        FROM (SELECT c.id, ${firstMail} AS asked FROM conversations c WHERE ${active} AND c.external_id IS NULL) f
      ) WHERE answered >= ${since} ORDER BY wait`),
    // Now, whatever the period: one that waits for longer must not drop out.
    // Snoozed counts too, since the customer has no answer yet.
    db.all<{ n: number }>(sql`
      SELECT count(*) AS n FROM (SELECT c.id, ${lastMail} AS asked FROM conversations c WHERE c.status <> 'closed' AND ${inMailbox}) w
      WHERE w.asked IS NOT NULL
        AND NOT EXISTS (SELECT 1 FROM messages a WHERE a.conversation_id = w.id AND ${isAnswer} AND a.created_at >= w.asked)`),
  ])
  return { conversations: started[0]!.n, answers: answers[0]!.n, firstAnswer: median(firsts.map((r) => r.wait)), waiting: waiting[0]!.n }
}
