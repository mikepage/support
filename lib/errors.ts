// Error responses in one shape: `{ error, code, params?, issues? }`. `error`
// is English for logs and clients that don't know the code; `code` is stable
// (a client translates it), so never rename or reuse one. Void's validator
// answers 400 with `{ error, issues }` itself; formatError keeps that shape.

import { HTTPException } from "hono/http-exception"

export const errorCodes = {
  unauthorized: "UNAUTHORIZED",
  forbidden: "FORBIDDEN",
  viewerReadOnly: "VIEWER_READ_ONLY",
  notFound: "NOT_FOUND",
  internal: "INTERNAL",
} as const

export type ErrorCode = (typeof errorCodes)[keyof typeof errorCodes]

export interface ErrorBody {
  error: string
  code: string
  /** Values a client interpolates into the code's translated message. */
  params?: Record<string, string>
  issues?: unknown[]
}

/**
 * An HTTPException whose response is the error body. Apps may pass their own
 * codes; the role check's are in `errorCodes`.
 */
export const accessError = (status: number, error: string, code: string, extra: Pick<ErrorBody, "params" | "issues"> = {}) => {
  const body: ErrorBody = { error, code, ...(extra.params ? { params: extra.params } : {}), ...(extra.issues ? { issues: extra.issues } : {}) }
  return new HTTPException(status as 400, { message: error, cause: body, res: Response.json(body, { status }) })
}

/** 404 for a record that isn't there. */
export const notFound = (error = "Not found") => accessError(404, error, errorCodes.notFound)

/**
 * For `app.onError` (Hono) or a Void error handler: any thrown error as
 * `{ error, code }`. An HTTPException with a response keeps it; one without
 * gets its status and message, and a `code` from `cause` when it has one.
 * Anything else is a 500 that doesn't leak its message.
 */
export const formatError = (err: unknown): Response => {
  if (err instanceof HTTPException) {
    if (err.res) return err.getResponse()
    const cause = (typeof err.cause === "object" && err.cause !== null ? err.cause : {}) as Partial<ErrorBody>
    const code = typeof cause.code === "string" ? cause.code : statusCodes[err.status] ?? `HTTP_${err.status}`
    const body: ErrorBody = { error: err.message || defaultMessages[err.status] || "Error", code }
    if (cause.params) body.params = cause.params
    if (Array.isArray(cause.issues)) body.issues = cause.issues
    return Response.json(body, { status: err.status })
  }
  return Response.json({ error: "Internal Server Error", code: errorCodes.internal } satisfies ErrorBody, { status: 500 })
}

const statusCodes: Record<number, string> = { 401: errorCodes.unauthorized, 403: errorCodes.forbidden, 404: errorCodes.notFound, 500: errorCodes.internal }
const defaultMessages: Record<number, string> = { 401: "Unauthorized", 403: "Forbidden", 404: "Not found" }
