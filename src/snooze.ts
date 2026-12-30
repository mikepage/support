// When a snoozed conversation can come back.
import type { MessageKey } from "./messages.ts"

const morning = (days: number) => {
  const date = new Date()
  date.setDate(date.getDate() + days)
  return date.setHours(9, 0, 0, 0)
}

export const snoozes: { key: MessageKey; until: () => number }[] = [
  { key: "snooze.hours", until: () => Date.now() + 3 * 3_600_000 },
  { key: "snooze.tomorrow", until: () => morning(1) },
  { key: "snooze.week", until: () => morning((8 - new Date().getDay()) % 7 || 7) },
]
