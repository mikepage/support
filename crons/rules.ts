// Every 15 minutes: the rules for mail that waits too long (lib/rules.ts).
// A second run of the same moment does nothing.
import { defineScheduled } from "void"
import { runWaitingRules } from "../lib/rules.ts"

export const cron = "*/15 * * * *"

export default defineScheduled(async (controller) => {
  await runWaitingRules(new Date(controller.scheduledTime))
})
