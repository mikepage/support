// Without Cloudflare Access (local dev, most other test files), no MCP client
// can sign in: /mcp answers 401, a password session included, and the app
// serves no OAuth endpoints of its own for a client to try.
import { expect, it } from "vitest"
import { call, owner } from "./harness.ts"
import { initialize, rpc } from "./mcp-client.ts"

it("answers 401, with or without a session", async () => {
  const { cookie } = await owner()
  for (const res of [await rpc(undefined, "tools/list"), await call("/mcp", { method: "POST", cookie, json: { jsonrpc: "2.0", id: 1, method: "tools/list" } }), await initialize({}), await call("/mcp", { cookie })]) {
    expect(res.status).toBe(401)
    expect(res.body.error.code).toBe(-32000)
  }
})

it("serves no OAuth endpoints or discovery", async () => {
  const { cookie } = await owner()
  for (const path of ["/.well-known/oauth-protected-resource/mcp", "/.well-known/oauth-authorization-server", "/api/auth/jwks", "/oauth/consent"]) expect((await call(path, { cookie })).status, path).toBe(404)
  expect((await call("/api/auth/oauth2/register", { method: "POST", json: { client_name: "X", redirect_uris: ["https://x.example/cb"] } })).status).toBe(404)
})
