// The shared addresses, and the texts people reuse in replies.
import { asc, db, eq } from "void/db"
import type * as z from "zod"
import { conversations, mailboxes, savedReplies } from "../db/schema.ts"
import { accessError, notFound } from "./errors.ts"
import type { Caller } from "./roles.ts"
import type { MailboxInput, SavedReplyInput } from "./schemas.ts"

export const listMailboxes = (_m: Caller) => db.select().from(mailboxes).orderBy(asc(mailboxes.name))

/** The saved row; 409 when another mailbox has one of its addresses, 404 when there is none. */
const taken = async <T>(save: Promise<T[]>): Promise<T> => {
  // Drizzle wraps D1's error: the constraint's name is on the cause.
  const rows = await save.catch((error: Error) => {
    if (/UNIQUE constraint/i.test(`${error.message} ${(error.cause as Error | undefined)?.message ?? ""}`)) throw accessError(409, "There is a mailbox with this address already.", "MAILBOX_EXISTS")
    throw error
  })
  if (!rows[0]) throw notFound("No such mailbox")
  return rows[0]
}

export const createMailbox = (_m: Caller, input: z.output<typeof MailboxInput>) => taken(db.insert(mailboxes).values(input).returning())

export const updateMailbox = (_m: Caller, id: string, input: z.output<typeof MailboxInput>) => taken(db.update(mailboxes).set(input).where(eq(mailboxes.id, id)).returning())

/** Only an empty one: a mailbox's conversations are not deleted with it. */
export const deleteMailbox = async (_m: Caller, id: string) => {
  if (await db.$count(conversations, eq(conversations.mailboxId, id))) throw accessError(409, "This mailbox has conversations, so it can't be deleted.", "MAILBOX_IN_USE")
  await db.delete(mailboxes).where(eq(mailboxes.id, id))
}

export const listSavedReplies = (_m: Caller) => db.select({ id: savedReplies.id, title: savedReplies.title, body: savedReplies.body }).from(savedReplies).orderBy(asc(savedReplies.title))

export const saveSavedReply = async (_m: Caller, { id, ...input }: z.output<typeof SavedReplyInput> & { id?: string | undefined }) => {
  if (!id) return void (await db.insert(savedReplies).values(input))
  const changed = await db.update(savedReplies).set(input).where(eq(savedReplies.id, id)).returning({ id: savedReplies.id })
  if (!changed.length) throw notFound("No such saved reply")
}

export const deleteSavedReply = async (_m: Caller, id: string) => void (await db.delete(savedReplies).where(eq(savedReplies.id, id)))
