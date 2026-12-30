// "Forgot your password?" on the sign-in page: also how an owner who was put in the database without a password gets one.
import { expect, it } from "vitest"
import { call, d1, password, rows, signIn } from "./harness.ts"

const ask = (email: string) => call("/api/auth/request-password-reset", { method: "POST", json: { email, redirectTo: "/reset-password" } })

it("mails a link to someone with an account, and never says who has one", async () => {
  const now = Date.now()
  await d1().prepare(`INSERT INTO user (id, name, email, "emailVerified", "createdAt", "updatedAt", role) VALUES ('ann', 'Ann', 'ann@example.com', 1, ?, ?, 'owner')`).bind(now, now).all()
  // With an owner there, nobody else can sign up.
  expect((await call("/api/auth/sign-up/email", { method: "POST", json: { name: "Eve", email: "eve@example.com", password } })).status).toBe(403)

  const [known, unknown] = [await ask("ann@example.com"), await ask("eve@example.com")]
  expect([known.status, unknown.status]).toEqual([200, 200])
  expect(unknown.body).toEqual(known.body)

  const links = await rows<{ identifier: string }>("SELECT identifier FROM verification")
  expect(links).toHaveLength(1)
  const token = links[0]!.identifier.replace("reset-password:", "")
  const set = () => call("/api/auth/reset-password", { method: "POST", json: { newPassword: password, token } })
  expect((await set()).status).toBe(200)
  expect(await signIn("ann@example.com")).toMatchObject({ id: "ann" })
  // It works once.
  expect((await set()).status).toBe(400)
})
