// Only the audience of Cloudflare Access's two values set: auth doesn't start,
// so nobody gets in, not with a good token and not with a password. On
// Wrangler's harness: Void's createTestApp() loads auth.ts itself, and stops there.
import { afterAll, beforeAll, expect, it } from "vitest"
import { createTestHarness, type TestHarness } from "wrangler"
import { as, AUD } from "./access-token.ts"

const origin = "http://localhost:8787"
let worker: TestHarness
beforeAll(async () => {
  worker = createTestHarness({
    root: new URL("..", import.meta.url).pathname,
    workers: [{ configPath: "dist/ssr/wrangler.json", secrets: { BETTER_AUTH_SECRET: "test-secret-test-secret-test-secret-0123456789", CF_ACCESS_AUD: AUD } }],
  })
  await worker.listen()
})
afterAll(() => worker?.close())

it("lets nobody in", async () => {
  const ann = (await as("ann@example.com")).headers
  // Without Access, /reset-password is a 200 even on this empty database.
  for (const path of ["/reset-password", "/", "/inbox", "/settings", "/sign-in", "/sign-up", "/api/me"]) {
    for (const headers of [{}, ann]) {
      const res = await worker.fetch(origin + path, { headers, redirect: "manual" })
      expect(res.status, path).toBeGreaterThanOrEqual(400)
      expect(res.headers.get("set-cookie") ?? "", path).not.toMatch(/session_token=[^;]/)
    }
  }
  const signUp = await worker.fetch(`${origin}/api/auth/sign-up/email`, { method: "POST", headers: { origin, "content-type": "application/json" }, body: JSON.stringify({ email: "x@example.com", password: "correct horse battery staple", name: "X" }) })
  expect(signUp.status).toBeGreaterThanOrEqual(400)
})
