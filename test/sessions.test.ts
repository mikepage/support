// Ended sessions go (crons/sessions.ts), on a local database.
import { expect, it } from "vitest"
import { readFileSync } from "node:fs"
import { db, sql } from "void/db"
import { createTestEnv } from "void/testing"
import sessions, { cron } from "../crons/sessions.ts"

it("deletes only the sessions that have ended", async () => {
  const t = await createTestEnv()
  await t.run(async () => {
    const now = Date.now()
    await db.run(sql`INSERT INTO user (id, name, email, "emailVerified", "createdAt", "updatedAt") VALUES ('u', 'Ann', 'ann@example.com', 1, ${now}, ${now})`)
    for (const [id, ends] of [["old", now - 1000], ["new", now + 1000]] as const) await db.run(sql`INSERT INTO session (id, token, "userId", "expiresAt", "createdAt", "updatedAt") VALUES (${id}, ${id}, 'u', ${ends}, ${now}, ${now})`)
    await (sessions as unknown as (controller: { scheduledTime: number }) => Promise<void>)({ scheduledTime: now })
    expect(await db.all(sql`SELECT id FROM session`)).toEqual([{ id: "new" }])
  })
  await t.dispose()
  expect(JSON.parse(readFileSync("dist/ssr/wrangler.json", "utf8")).triggers.crons).toContain(cron)
})
