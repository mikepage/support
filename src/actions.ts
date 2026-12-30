// Running a page's actions from a button or a form: one after another, so one
// isn't cut off by the next, with the last error to show.
import { type ActionResult, getValidationErrors, useRouter } from "@void/react"
import { useMemo, useState } from "react"
import { useFailure } from "./failure.ts"

// Only event handlers and effects in the browser add to it, never the server.
let queue: Promise<unknown> = Promise.resolve()
/** Runs something else in that line, such as a refresh. What goes wrong there is not worth telling. */
export const inLine = (work: () => Promise<unknown>) => (queue = queue.then(work).catch(() => undefined))

/** Loads the page's data again, when what runs now is done. */
export const useRefresh = () => {
  const router = useRouter()
  return useMemo(() => () => inLine(() => router.refresh()), [router])
}

export const useActions = () => {
  const say = useFailure()
  const [error, setError] = useState<string | null>(null)
  /** By field, of the last action. */
  const [errors, setErrors] = useState<Record<string, string | undefined>>({})
  const [pending, setPending] = useState(false)

  const run = useMemo(() => {
    /** Runs `() => action(…)` after those before it. Whether it worked. */
    const act = (send: () => Promise<ActionResult<any, any>>): Promise<boolean> => {
      setPending(true)
      const done = queue.then(async () => {
        const failed = (e: unknown) => {
          setErrors(getValidationErrors((e as { body?: unknown }).body) ?? {})
          setError(say(e))
          return false
        }
        try {
          const result = await send()
          if (!result.ok) return failed(result.error)
          setError(null)
          setErrors({})
          return true
        } catch (e) {
          // Leaving the page while it runs isn't a failure to show.
          return (e as Error).name === "AbortError" ? false : failed(e)
        } finally {
          setPending(false)
        }
      })
      queue = done
      return done
    }
    /** For what the page itself finds wrong. */
    const refuse = (message: string | null) => {
      setErrors({})
      setError(message)
    }
    return { act, refuse, clear: () => refuse(null) }
  }, [say])

  /** In a form that shows `errors` with its fields: only what isn't about one of them. */
  const formError = Object.keys(errors).length ? null : error
  return { ...run, error, formError, errors, pending }
}
