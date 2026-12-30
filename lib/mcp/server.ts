// The MCP server at /mcp, on @modelcontextprotocol/server: stateless, one
// JSON body per POST, a fresh McpServer per request (a long-lived server loop
// is what hangs a Worker isolate).
//
// - MCP 2026-07-28 through the SDK's createMcpHandler (responseMode "json").
// - The 2025 era (2025-03-26 to 2025-11-25) routed by hand with
//   isLegacyRequest onto a stateless transport with JSON responses: the
//   SDK's own fallback streams SSE. Same wiring as Studio.
//
// The caller is the request's Better Auth session, which Void's
// cloudflareAccess plugin builds from the Cf-Access-Jwt-Assertion header.
// Access's Managed OAuth is the only way a client signs in: no bearer tokens
// of the app's own.

import type { Access } from "../roles.ts"
import { createMcpHandler, isLegacyRequest, McpServer, WebStandardStreamableHTTPServerTransport, type CallToolResult } from "@modelcontextprotocol/server"
import type { Context } from "hono"
import { HTTPException } from "hono/http-exception"
import * as z from "zod"

export const MODERN_VERSION = "2026-07-28"
export const LEGACY_VERSIONS = ["2025-11-25", "2025-06-18", "2025-03-26"] as const
export const SUPPORTED_VERSIONS = [MODERN_VERSION, ...LEGACY_VERSIONS]

/** Read tools by name; every other tool writes, so a new tool is a write until named like a read. */
export const READ_TOOL = /^(list_|get_|read_)|^whoami$/

export interface ToolAnnotations {
  title?: string
  readOnlyHint?: boolean
  destructiveHint?: boolean
  idempotentHint?: boolean
  openWorldHint?: boolean
}

/** What a tool runs with: the session's user and their role. */
export interface ToolContext {
  /** The Hono context of the /mcp request (env, bindings, headers). */
  c: Context
  user: { id: string; name: string; email: string }
  /** The user's role, read on this request; null without one. */
  role: string | null
  /** "modern" for 2026-07-28, "legacy" for the 2025 era. */
  era: "modern" | "legacy"
}

export interface ToolDefinition<I extends z.ZodType = z.ZodType> {
  name: string
  description: string
  input: I
  /**
   * Whether the tool changes anything. Defaults by name: `list_`, `get_`,
   * `read_` and `whoami` read, everything else writes. A write is refused
   * for a role that can't change anything (a viewer).
   */
  write?: boolean
  /** What the user's role needs, checked through lib/roles.ts before the tool runs. */
  permission?: Record<string, string[]>
  annotations?: ToolAnnotations
  run: (input: z.output<I>, ctx: ToolContext) => Promise<unknown>
}

export const defineTool = <I extends z.ZodType>(tool: ToolDefinition<I>) => tool

export interface McpServerOptions {
  name: string
  version: string
  instructions?: string
  /** The app's roles (lib/access.ts). */
  access: Access
  tools: ToolDefinition<any>[]
  /**
   * Whether /mcp serves at all, read per request: only behind Cloudflare
   * Access, where Access signs MCP clients in. Off, every request is a 401.
   */
  enabled: () => boolean
}

/** Void's auth middleware leaves these on the context. */
interface SessionVars {
  user?: { id: string } | null
}

const unauthorized = (message: string) => Response.json({ jsonrpc: "2.0", error: { code: -32000, message }, id: null }, { status: 401, headers: { "cache-control": "no-store" } })

/** A failure the model should read: it goes back as an `isError` result. */
export class ToolError extends Error {}

/**
 * What a client may see of an error: validation issues, ToolErrors and 4xx
 * HTTP errors say what to fix; anything else (a D1 error, a bug) stays in
 * the logs.
 */
const publicMessage = async (error: unknown): Promise<string> => {
  if (error instanceof z.ZodError) return error.issues.map((i) => `${i.path.join(".") || "(input)"}: ${i.message}`).join("; ")
  if (error instanceof ToolError) return error.message
  if (error instanceof HTTPException && error.status < 500) {
    // Void's validator shape: { error, issues: [{ slot, issues: [{ path, message }] }] }.
    const body = (await error.res?.clone().json().catch(() => null)) as { error?: string; issues?: { issues?: { path?: unknown; message?: string }[] }[] } | null
    const issues = (body?.issues ?? []).flatMap((slot) => slot.issues ?? []).map((i) => `${[i.path].flat().join(".")}: ${i.message}`)
    return [body?.error ?? error.message, ...issues].join("; ")
  }
  console.error(JSON.stringify({ level: "error", message: "mcp tool failed", error: error instanceof Error ? { name: error.name, message: error.message, stack: error.stack } : String(error) }))
  return "Internal error"
}

/**
 * The result envelope. 2026-07-28 clients get `structuredContent` only. On
 * the 2025 era, OpenAI's connectors truncate and page through a serialized
 * JSON text block, so they get `structuredContent` only too; every other
 * client gets both, so none is left empty-handed.
 */
const toolResult = (payload: unknown, era: "modern" | "legacy", client: string) => {
  const structured = (Array.isArray(payload) ? { items: payload } : (payload ?? {})) as Record<string, unknown>
  const structuredOnly = era === "modern" || client.includes("openai") || client.includes("chatgpt")
  return structuredOnly ? { content: [], structuredContent: structured } : { content: [{ type: "text", text: JSON.stringify(structured) }], structuredContent: structured }
}

interface D1 {
  prepare(query: string): { bind(...values: unknown[]): { first<T>(): Promise<T | null> } }
}

/** What the factory reads back from the SDK's authInfo pass-through. */
interface RequestScope {
  c: Context
  user: ToolContext["user"]
  /** The user's role, read with the user on this request. */
  role: string | null
}

/**
 * The MCP endpoint as a route handler, for GET, POST and DELETE:
 *
 *   // routes/mcp.ts
 *   export { mcp as GET, mcp as POST, mcp as DELETE } from "../lib/mcp.ts"
 */
export const mcpServer = (options: McpServerOptions) => {
  const tools = options.tools.map((tool) => ({ tool, write: tool.write ?? !READ_TOOL.test(tool.name) }))
  const { access } = options

  // One McpServer per request, with every tool bound to the request's caller.
  const build = (scope: RequestScope, era: "modern" | "legacy") => {
    const { c, user, role } = scope
    const server = new McpServer({ name: options.name, version: options.version }, options.instructions ? { instructions: options.instructions } : {})
    for (const { tool, write } of tools) {
      server.registerTool(tool.name, { description: tool.description, inputSchema: tool.input, annotations: { readOnlyHint: !write, ...tool.annotations } }, async (input: unknown): Promise<CallToolResult> => {
        try {
          // The role is read on every request: a changed role counts now, not
          // when the session expires.
          if ((tool.permission || write) && !role) throw new ToolError("Forbidden")
          if (write && access.isReadOnly(role)) throw new ToolError(`Your role is ${role}, which can read but not change anything. Ask an owner or admin to change your role.`)
          if (tool.permission && !access.can(role, tool.permission as never)) throw new ToolError("Forbidden")
          const ctx: ToolContext = { c, user, role, era }
          const result = await tool.run(input, ctx)
          return toolResult(result, era, (c.req.header("user-agent") ?? "").toLowerCase()) as CallToolResult
        } catch (error) {
          // Tool errors go back to the model as results, so it can correct itself.
          return { content: [{ type: "text", text: await publicMessage(error) }], isError: true }
        }
      })
    }
    return server
  }

  const modern = createMcpHandler(({ authInfo, era }) => build(authInfo?.extra as unknown as RequestScope, era), { responseMode: "json", legacy: "reject" })

  return async (c: Context): Promise<Response> => {
    const session = (c.var as SessionVars).user
    if (!options.enabled() || !session) return unauthorized("Unauthorized: sign in through Cloudflare Access")
    if (c.req.method !== "POST") return c.body(null, 405, { allow: "POST" })

    // The session is cached for a few minutes: a deleted or banned user is
    // refused now, and the role is read now.
    const user = await (c.env as { DB: D1 }).DB.prepare("SELECT * FROM user WHERE id = ? LIMIT 1").bind(session.id).first<{ id: string; name: string; email: string; role?: string | null; banned?: unknown; banExpires?: unknown }>()
    const banned = user?.banned === true || user?.banned === 1
    if (!user || (banned && (user.banExpires == null || Number(new Date(user.banExpires as string | number)) > Date.now()))) {
      return c.json({ jsonrpc: "2.0", error: { code: -32000, message: "Unauthorized: this account can no longer sign in" }, id: null }, 401)
    }

    const scope: RequestScope = { c, user: { id: user.id, name: user.name, email: user.email }, role: user.role || null }
    const authInfo = { token: "", clientId: "", scopes: [], extra: scope as unknown as Record<string, unknown> }

    // The SDK answers 406 unless Accept names both JSON and SSE. Every answer
    // here is JSON, so a client that leaves it out is served anyway.
    let request = c.req.raw
    if (!/application\/json/.test(request.headers.get("accept") ?? "") || !/text\/event-stream/.test(request.headers.get("accept") ?? "")) {
      const headers = new Headers(request.headers)
      headers.set("accept", "application/json, text/event-stream")
      request = new Request(request, { headers })
    }

    if (await isLegacyRequest(request)) {
      const transport = new WebStandardStreamableHTTPServerTransport({ sessionIdGenerator: undefined, enableJsonResponse: true })
      await build(scope, "legacy").connect(transport)
      return transport.handleRequest(request, { authInfo })
    }
    return modern.fetch(request, { authInfo })
  }
}
