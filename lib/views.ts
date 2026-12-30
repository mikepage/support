// Shared views, as in Front: the inbox seen through a filter, such as one
// team's mail or what has waited too long. Its filters all have to fit; within
// one, any of the values does. The tabs (open, mine…) work inside it.
import { asc, db, eq, sql } from "void/db"
import type * as z from "zod"
import { savedViews } from "../db/schema.ts"
import { notFound } from "./errors.ts"
import type { Caller } from "./roles.ts"
import type { ViewInput, ViewUpdate } from "./schemas.ts"

export type SavedView = typeof savedViews.$inferSelect
const inOrder = () => db.select().from(savedViews).orderBy(asc(savedViews.position), asc(savedViews.createdAt))

export const listViews = (_m: Caller) => inOrder()

export const createView = async (_m: Caller, input: z.output<typeof ViewInput>) => {
  const [end] = await db.select({ position: sql<number>`coalesce(max(${savedViews.position}), 0)` }).from(savedViews)
  await db.insert(savedViews).values({ ...input, position: end!.position + 1 })
}

export const updateView = async (_m: Caller, { id, ...input }: z.output<typeof ViewUpdate>) => {
  const changed = await db.update(savedViews).set(input).where(eq(savedViews.id, id)).returning({ id: savedViews.id })
  if (!changed.length) throw notFound("No such view")
}

/** One place earlier. */
export const raiseView = async (_m: Caller, id: string) => {
  const order = (await inOrder()).map((v) => v.id)
  const at = order.indexOf(id)
  if (at < 0) throw notFound("No such view")
  if (at === 0) return
  order.splice(at - 1, 0, ...order.splice(at, 1))
  const [first, ...rest] = order.map((view, position) => db.update(savedViews).set({ position: position + 1 }).where(eq(savedViews.id, view)))
  await db.batch([first!, ...rest])
}

export const deleteView = async (_m: Caller, id: string) => void (await db.delete(savedViews).where(eq(savedViews.id, id)))
