// The built Worker (`vite build`) in workerd through Void's createTestApp(),
// which migrates its D1, and helpers to sign up the owner and add users
// through Void's auth.
import { afterAll, beforeAll, expect } from "vitest"
import { createTestApp, type TestApp } from "void/testing"
import { fake } from "./fake.ts"

export const origin = "http://localhost:8787"
let app: TestApp
let n = 0

/** More values for this test file's Worker; set them at the file's top level. */
export const vars: Record<string, string> = {}

beforeAll(async () => {
  const url = await fake.start()
  app = await createTestApp({
    root: new URL("..", import.meta.url).pathname,
    vars: {
      MAIL_API_URL: `${url}/send-mail`,
      ASSISTANT: "on",
      COMPANY_INFO: "on",
      AI_API_URL: `${url}/ai`,
      INTERCOM_ACCESS_TOKEN: "intercom-token",
      INTERCOM_API_URL: url,
      FRONT_API_TOKEN: "front-token",
      FRONT_API_URL: url,
      ZENDESK_URL: url,
      ZENDESK_EMAIL: "admin@example.com",
      ZENDESK_API_TOKEN: "zendesk-token",
      ...vars,
    },
  })
})
afterAll(async () => {
  await app?.dispose()
  fake.stop()
})

/** A request with a body as it is, for uploads. */
export const post = async (path: string, body: Uint8Array<ArrayBuffer>, headers: Record<string, string>) => {
  const res = await app.fetch(origin + path, { method: "POST", headers, body })
  return { status: res.status, body: (await res.json()) as any }
}

/** Hands a mail to the Worker's email handler, as Email Routing does. The reason when it is refused. */
export const email = async (from: string, to: string, raw: Uint8Array<ArrayBuffer>) => {
  const res = await app.fetch(`${origin}/cdn-cgi/local/email?${new URLSearchParams({ from, to }).toString()}`, { method: "POST", body: raw })
  const text = await res.text()
  if (!res.ok && !text.includes("rejected email")) throw new Error(text)
  return res.ok ? null : text.split("reason: ")[1]!
}

/** Puts a message on one of the app's queues. */
export const enqueue = (queue: "MAIL_EVENTS" | "OUTGOING", message: unknown) => (app.env[`QUEUE_${queue}`] as { send(m: unknown): Promise<void> }).send(message)

export const d1 = () => app.env["DB"] as { prepare(sql: string): { bind(...v: unknown[]): { all<T>(): Promise<{ results: T[] }> } } }
export const rows = async <T = any>(sql: string, ...values: unknown[]) => (await d1().prepare(sql).bind(...values).all<T>()).results

export type Res = { status: number; headers: Headers; body: any; text: string }

export const call = async (path: string, init: { method?: string; json?: unknown; cookie?: string; headers?: Record<string, string> } = {}): Promise<Res> => {
  // A new client IP per request, so per-IP limits don't add up across tests.
  const headers: Record<string, string> = { origin, "cf-connecting-ip": `203.0.113.${++n % 250}`, ...init.headers }
  if (init.cookie) headers["cookie"] = init.cookie
  if (init.json !== undefined) headers["content-type"] = "application/json"
  const res = await app.fetch(origin + path, { method: init.method ?? "GET", headers, ...(init.json !== undefined ? { body: JSON.stringify(init.json) } : {}), redirect: "manual" })
  const text = await res.text()
  return { status: res.status, headers: res.headers as unknown as Headers, text, body: text.startsWith("{") || text.startsWith("[") ? JSON.parse(text) : text }
}

// Later Set-Cookie values replace earlier ones of the same name.
export const mergeCookies = (cookie: string, res: Pick<Res, "headers">) => {
  const jar = new Map(cookie.split("; ").filter(Boolean).map((c) => [c.split("=")[0], c] as const))
  for (const c of res.headers.getSetCookie()) jar.set(c.split("=")[0]!, c.split(";")[0]!)
  return [...jar.values()].join("; ")
}

export const password = "correct horse battery staple"

export const signIn = async (email: string) => {
  const res = await call("/api/auth/sign-in/email", { method: "POST", json: { email, password } })
  expect(res.status).toBe(200)
  return { cookie: mergeCookies("", res), id: res.body.user.id as string }
}

let first: Promise<{ cookie: string; id: string }> | undefined

/** The owner: the first sign-up (lib/users.ts), made once per test file. */
export const owner = () =>
  (first ??= (async () => {
    const res = await call("/api/auth/sign-up/email", { method: "POST", json: { email: "owner@example.com", password, name: "owner" } })
    expect(res.status).toBe(200)
    return { cookie: mergeCookies("", res), id: res.body.user.id as string }
  })())

/** An owner or admin adds a user with a role through the admin plugin; they sign in. */
export const addUser = async (email: string, role: "admin" | "member" | "viewer", by?: { cookie: string }) => {
  const res = await call("/api/auth/admin/create-user", { method: "POST", json: { email, name: email.split("@")[0], role, password }, cookie: (by ?? (await owner())).cookie })
  expect(res.status).toBe(200)
  return signIn(email)
}

/** A page's visible text: markup, attributes, scripts and styles dropped. */
export const visible = (html: string) =>
  html
    .replace(/<(script|style)[\s\S]*?<\/\1>/g, "")
    .replace(/<[^>]+>/g, " ")
    .replace(/\s+/g, " ")
