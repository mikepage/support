// Every 15 minutes: sessions that have ended. MCP clients keep no cookies,
// so each of their calls leaves one behind.
import { defineScheduled } from "void"
import { db, sql } from "void/db"

export const cron = "*/15 * * * *"

export default defineScheduled(async (controller) => {
  await db.run(sql`DELETE FROM session WHERE "expiresAt" < ${controller.scheduledTime}`)
})
