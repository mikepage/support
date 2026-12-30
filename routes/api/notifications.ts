// GET /api/notifications: the caller's own, for the bell. POST marks them
// read ({ read: true }, or a conversation's id) or sets { mail }, and answers
// the same.
import { defineHandler } from "void"
import { access } from "../../lib/access.ts"
import { changeNotifications, listNotifications } from "../../lib/notifications.ts"
import { NotificationsInput } from "../../lib/schemas.ts"

export const GET = defineHandler(async (c) => listNotifications(await access.requireRole(c, { conversation: ["update"] })))

export const POST = defineHandler.withValidator({ body: NotificationsInput })(async (c, { body }) => {
  const m = await access.requireRole(c, { conversation: ["update"] })
  await changeNotifications(m, body)
  return listNotifications(m)
})
