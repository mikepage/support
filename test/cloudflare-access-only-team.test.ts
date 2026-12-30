// Only the team of Cloudflare Access's two values set: nobody gets in, not
// with a good token and not with a password.
import { expect, it } from "vitest"
import { as, ISSUER } from "./access-token.ts"
import { call, password, rows, vars } from "./harness.ts"

Object.assign(vars, { CF_ACCESS_TEAM_DOMAIN: ISSUER })

it("lets nobody in", async () => {
  const ann = await as("ann@example.com")
  for (const path of ["/", "/inbox", "/settings", "/sign-in", "/sign-up", "/api/me"]) {
    for (const init of [{}, ann]) {
      const res = await call(path, init)
      expect(res.status, path).toBeGreaterThanOrEqual(400)
      expect(res.headers.getSetCookie().filter((c) => /session_token=[^;]/.test(c)), path).toEqual([])
    }
  }
  const signUp = await call("/api/auth/sign-up/email", { method: "POST", json: { email: "x@example.com", password, name: "X" } })
  expect(signUp.status).toBeGreaterThanOrEqual(400)
  expect(await rows("SELECT id FROM user")).toEqual([])
})
