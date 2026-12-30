// Every 5 minutes: a mail about what someone hasn't read (lib/notifications.ts).
// A second run of the same moment does nothing.
import { defineScheduled } from "void"
import { mailUnread } from "../lib/notifications.ts"

export const cron = "*/5 * * * *"

export default defineScheduled(async (controller) => {
  await mailUnread(new Date(controller.scheduledTime))
})
