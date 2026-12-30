// What went wrong, in the reader's language: a refused action answers
// `{ error, code }` (lib/errors.ts), and the code has a text in messages.ts.
import { useMemo } from "react"
import { i18n, useI18n, type MessageKey } from "./i18n.ts"

const codeOf = (body: unknown): unknown => {
  if (typeof body === "string") {
    try {
      return codeOf(JSON.parse(body))
    } catch {
      return undefined
    }
  }
  return typeof body === "object" && body !== null && "code" in body ? body.code : undefined
}

/** The text for an error from action(), or from a fetch as `{ body }`. */
export const useFailure = () => {
  const { t } = useI18n()
  return useMemo(
    () => (error: unknown): string => {
      const key = `error.${String(codeOf((error as { body?: unknown } | null)?.body))}`
      return t((key in i18n.messages ? key : "action.failed") as MessageKey)
    },
    [t],
  )
}
