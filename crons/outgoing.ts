// Every 5 minutes: mail that should have gone out through queues/outgoing.ts
// and is still here.
import { defineScheduled } from "void"
import { sendLeftOver } from "../lib/mail/outbound.ts"

export const cron = "*/5 * * * *"

export default defineScheduled(async (controller) => {
  await sendLeftOver(new Date(controller.scheduledTime))
})
