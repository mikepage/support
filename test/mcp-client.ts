// A small MCP client for the tests: JSON-RPC on /mcp as Access's Managed
// OAuth forwards a client's calls, with Cloudflare Access's token on every
// request and no cookies (test/access-token.ts signs it).
import { call } from "./harness.ts"

/** Who calls: Access's token header (`as(email)`), or nothing for an anonymous call. */
export type Caller = { headers?: Record<string, string> }

let id = 0
const accept = "application/json, text/event-stream"
const meta = { "io.modelcontextprotocol/protocolVersion": "2026-07-28", "io.modelcontextprotocol/clientCapabilities": {}, "io.modelcontextprotocol/clientInfo": { name: "test", version: "1" } }

/** A request on the 2026-07-28 protocol; `headers` override the ones derived from the call. */
export const rpc = (by: Caller | undefined, method: string, params: Record<string, unknown> = {}, headers: Record<string, string> = {}) =>
  call("/mcp", {
    method: "POST",
    headers: { accept, "mcp-protocol-version": "2026-07-28", "mcp-method": method, ...(params["name"] ? { "mcp-name": String(params["name"]) } : {}), ...by?.headers, ...headers },
    json: { jsonrpc: "2.0", id: ++id, method, params: { ...params, _meta: meta } },
  })

/** A tool's result. */
export const tool = async (by: Caller, name: string, args: Record<string, unknown> = {}) => (await rpc(by, "tools/call", { name, arguments: args })).body.result

/** A JSON body as a client on the 2025 protocol sends it: no MCP headers, no Accept. */
export const post = (by: Caller, body: unknown) => call("/mcp", { method: "POST", headers: { ...by.headers }, json: body })

/** The handshake of a client on the 2025 protocol. */
export const initialize = (by: Caller) =>
  call("/mcp", {
    method: "POST",
    headers: { accept, ...by.headers },
    json: { jsonrpc: "2.0", id: ++id, method: "initialize", params: { protocolVersion: "2025-11-25", capabilities: {}, clientInfo: { name: "test", version: "1" } } },
  })
