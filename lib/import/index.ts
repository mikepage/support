// Copies conversations from Intercom, Front or Zendesk into a mailbox. A run
// is a row in `imports`; queues/imports.ts does one page of it per message.
// It never sends mail and never changes anything in the other tool.
//
// Running it again is safe: conversations and messages keep the other tool's
// id (externalId), so what is here stays as it is and only new messages are
// added. A status or assignee changed here is not changed back.
import { and, db, desc, eq, inArray, sql } from "void/db"
import { env } from "void/env"
import { queues } from "void/queues"
import { storage } from "void/storage"
import { attachments, conversations, imports, mailboxes, merges, messages } from "../../db/schema.ts"
import { erasedAt } from "../erase.ts"
import { accessError, notFound } from "../errors.ts"
import { htmlToText, previewOf } from "../mail/format.ts"
import { upsertContact, type StoredBody } from "../mail/inbound.ts"
import type { Caller } from "../roles.ts"
import { sources, type Source } from "../schemas.ts"
import { front } from "./front.ts"
import { intercom } from "./intercom.ts"
import { SlowDown, type SourceApi, type SourceConversation, type SourceFile } from "./source.ts"
import { zendesk } from "./zendesk.ts"

const largest = 25 * 1024 * 1024
const largeBody = 256 * 1024

/** The tool's API, or null while its token isn't set (env.ts). */
const apiOf = (source: Source): SourceApi | null => {
  if (source === "intercom") return env.INTERCOM_ACCESS_TOKEN ? intercom({ url: env.INTERCOM_API_URL, token: env.INTERCOM_ACCESS_TOKEN }) : null
  if (source === "front") return env.FRONT_API_TOKEN ? front({ url: env.FRONT_API_URL, token: env.FRONT_API_TOKEN }) : null
  return env.ZENDESK_URL && env.ZENDESK_EMAIL && env.ZENDESK_API_TOKEN ? zendesk({ url: env.ZENDESK_URL, email: env.ZENDESK_EMAIL, token: env.ZENDESK_API_TOKEN }) : null
}

/** The tools a run can be started for. */
export const configured = () => sources.filter((source) => apiOf(source))

export const listImports = async (_m: Caller) => {
  const rows = await db.select({ run: imports, mailbox: mailboxes.name }).from(imports).innerJoin(mailboxes, eq(mailboxes.id, imports.mailboxId)).orderBy(desc(imports.createdAt)).limit(20)
  return rows.map(({ run, mailbox }) => ({
    id: run.id,
    source: run.source,
    mailbox,
    status: run.status,
    imported: run.imported,
    unchanged: run.unchanged,
    skipped: run.skipped,
    missingFiles: run.missingFiles,
    error: run.error,
    at: run.createdAt.getTime(),
  }))
}

export const startImport = async (_m: Caller, input: { source: Source; mailboxId: string }) => {
  if (!apiOf(input.source)) throw accessError(409, "The token for this tool is not set.", "NOT_CONFIGURED")
  if (!(await db.$count(mailboxes, eq(mailboxes.id, input.mailboxId)))) throw notFound("No such mailbox")
  if (await db.$count(imports, and(eq(imports.source, input.source), eq(imports.status, "running")))) throw accessError(409, "An import from this tool is running already.", "IMPORT_RUNNING")
  const [run] = await db.insert(imports).values(input).returning()
  await queues.imports.send({ id: run!.id })
}

export const stopImport = async (_m: Caller, id: string) => {
  await db.update(imports).set({ status: "stopped" }).where(and(eq(imports.id, id), eq(imports.status, "running")))
}

/** A failed or stopped run goes on from the page it was at. */
export const resumeImport = async (_m: Caller, id: string) => {
  const resumed = await db.update(imports).set({ status: "running", error: null }).where(and(eq(imports.id, id), inArray(imports.status, ["failed", "stopped"]))).returning({ id: imports.id })
  if (resumed.length) await queues.imports.send({ id })
}

export const failImport = async (id: string, error: string) => {
  await db.update(imports).set({ status: "failed", error: error.slice(0, 500) }).where(and(eq(imports.id, id), eq(imports.status, "running")))
}

/** One page of a run. Whether there is another; SlowDown when the tool asks to wait. */
export const importPage = async (id: string): Promise<boolean> => {
  const [run] = await db.select().from(imports).where(eq(imports.id, id)).limit(1)
  if (run?.status !== "running") return false
  const api = apiOf(run.source)
  if (!api) throw new Error("The token for this tool is not set.")

  const page = await api.page(run.cursor)
  for (const conversation of page.conversations) {
    const { result, missingFiles } = await store(run.source, run.mailboxId, conversation)
    // Counted one by one: when the tool asks to wait halfway, the page starts
    // over, and what was done already counts as unchanged then.
    await db
      .update(imports)
      .set({ [result]: sql`${imports[result]} + 1`, missingFiles: sql`${imports.missingFiles} + ${missingFiles}` })
      .where(eq(imports.id, id))
  }
  // Only while it runs: it may have been stopped meanwhile.
  const [next] = await db
    .update(imports)
    .set({ cursor: page.next ?? run.cursor, status: page.next ? "running" : "done" })
    .where(and(eq(imports.id, id), eq(imports.status, "running")))
    .returning({ status: imports.status })
  return next?.status === "running"
}

type Stored = { result: "imported" | "unchanged" | "skipped"; missingFiles: number }

const store = async (source: Source, mailboxId: string, item: SourceConversation): Promise<Stored> => {
  const externalId = `${source}:${item.id}`
  const [own] = await db.select({ id: conversations.id, updatedAt: conversations.externalUpdatedAt, lastMessageAt: conversations.lastMessageAt }).from(conversations).where(eq(conversations.externalId, externalId)).limit(1)
  // Put into another conversation here: what is new goes there.
  const [merged] = own ? [] : await db.select({ id: conversations.id, updatedAt: merges.externalUpdatedAt, lastMessageAt: conversations.lastMessageAt }).from(merges).innerJoin(conversations, eq(conversations.id, merges.conversationId)).where(eq(merges.externalId, externalId)).limit(1)
  const known = own ?? merged
  if (known?.updatedAt && known.updatedAt >= item.updatedAt) return { result: "unchanged", missingFiles: 0 }

  const full = await item.load()
  const email = full?.contact.email?.trim().toLowerCase()
  if (!full || !email?.includes("@")) return { result: "skipped", missingFiles: 0 }
  // What was removed here because the customer asked for it stays away.
  const erased = await erasedAt([email, ...full.messages.flatMap((m) => m.email?.toLowerCase() ?? [])])
  const removed = (address: string | undefined, at: Date) => at <= (erased.get(address ?? "") ?? new Date(0))
  full.messages = full.messages.filter((m) => !removed(email, m.at) && !removed(m.email?.toLowerCase(), m.at))
  if (!full.messages.length) return { result: "skipped", missingFiles: 0 }

  const contact = await upsertContact(email, full.contact.name)
  const externalIdOf = (id: string) => `${source}:${id}`
  const here = known ? new Set((await db.select({ id: messages.externalId }).from(messages).where(eq(messages.conversationId, known.id))).map((m) => m.id)) : new Set()
  const fresh = full.messages.filter((m) => !here.has(externalIdOf(m.id))).sort((a, b) => a.at.getTime() - b.at.getTime())
  const textOf = (m: (typeof fresh)[number]) => m.text?.trim() || htmlToText(m.html)
  const last = full.messages.reduce((a, b) => (b.at > a.at ? b : a))

  const conversationId = known?.id ?? crypto.randomUUID()
  if (!known) {
    await db.insert(conversations).values({
      id: conversationId,
      mailboxId,
      contactId: contact.id,
      subject: full.subject?.trim().slice(0, 500) || previewOf(textOf(full.messages[0]!), 80) || "(no subject)",
      preview: previewOf(textOf(last)),
      // Snoozed without a time (until the next answer) has no match here.
      status: full.status === "snoozed" && !full.snoozedUntil ? "open" : full.status,
      snoozedUntil: full.status === "snoozed" ? full.snoozedUntil : null,
      lastMessageAt: last.at,
      createdAt: full.messages.reduce((a, b) => (b.at < a.at ? b : a)).at,
      externalId,
    })
  }

  let missingFiles = 0
  for (const m of fresh) {
    const id = crypto.randomUUID()
    const text = textOf(m)
    const html = m.html?.trim() ? m.html : null
    const large = text.length + (html?.length ?? 0) > largeBody
    const bodyKey = large ? `bodies/${id}.json` : null
    if (bodyKey) await storage.put(bodyKey, JSON.stringify({ text, html } satisfies StoredBody))
    const files = []
    for (const file of m.files) {
      const content = await download(file)
      if (!content) {
        missingFiles++
        continue
      }
      const fileId = crypto.randomUUID()
      const key = `attachments/${id}/${fileId}`
      await storage.put(key, content, { httpMetadata: { contentType: "application/octet-stream" } })
      files.push({ id: fileId, messageId: id, filename: file.filename.slice(0, 200), contentType: file.contentType, size: content.byteLength, key, contentId: null })
    }
    await db.batch([
      db.insert(messages).values({
        id,
        conversationId,
        mailboxId,
        direction: m.direction,
        authorName: m.direction === "in" ? null : m.name,
        fromEmail: m.direction === "in" ? (m.email?.toLowerCase() ?? email) : null,
        fromName: m.direction === "in" ? m.name : null,
        toEmail: m.direction === "out" ? email : null,
        text: large ? text.slice(0, 20_000) : text,
        html: large ? null : html,
        bodyKey,
        status: m.direction === "out" ? "sent" : null,
        externalId: externalIdOf(m.id),
        createdAt: m.at,
      }),
      ...files.map((f) => db.insert(attachments).values(f)),
    ])
  }

  // Last: a run that stops before this looks at the conversation again.
  const newer = known && last.at > known.lastMessageAt ? { lastMessageAt: last.at, preview: previewOf(textOf(last)) } : {}
  if (merged) {
    if (newer.lastMessageAt) await db.update(conversations).set(newer).where(eq(conversations.id, conversationId))
    await db.update(merges).set({ externalUpdatedAt: item.updatedAt }).where(eq(merges.externalId, externalId))
  } else await db.update(conversations).set({ externalUpdatedAt: item.updatedAt, ...newer }).where(eq(conversations.id, conversationId))
  return { result: "imported", missingFiles }
}

/** An attachment's bytes, or null when it is gone or over 25 MB. */
const download = async (file: SourceFile): Promise<ArrayBuffer | null> => {
  const res = await fetch(file.url, { headers: file.headers ?? {}, signal: AbortSignal.timeout(60_000) }).catch(() => null)
  if (res?.status === 429) throw new SlowDown(60)
  if (!res?.ok || Number(res.headers.get("content-length") ?? 0) > largest) {
    await res?.body?.cancel()
    return null
  }
  const content = await res.arrayBuffer()
  return content.byteLength > largest ? null : content
}
