// Every 15 minutes: who isn't with their company yet, and what the website of
// a few companies says (lib/company-info.ts). A second run finds the next ones.
import { defineScheduled } from "void"
import { linkWaiting } from "../lib/companies.ts"
import { lookUpDue } from "../lib/company-info.ts"

export const cron = "*/15 * * * *"

export default defineScheduled(async (controller) => {
  await linkWaiting()
  await lookUpDue(new Date(controller.scheduledTime))
})
