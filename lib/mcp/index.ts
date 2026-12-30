// mcp/: an MCP server for a Void app behind Cloudflare Access. Access's
// Managed OAuth signs MCP clients in, and the token it forwards is the
// session (void/auth/cloudflare-access in auth.ts): the app has no OAuth
// server of its own. Agents act as the user who connected them, with that
// user's role.
//
//   lib/mcp.ts              export const mcp = mcpServer({ name, version, access, enabled: viaAccess, tools: [defineTool(...)] })
//   routes/mcp.ts           export { mcp as GET, mcp as POST, mcp as DELETE } from "../lib/mcp.ts"

export {
  defineTool,
  LEGACY_VERSIONS,
  MODERN_VERSION,
  mcpServer,
  READ_TOOL,
  SUPPORTED_VERSIONS,
  ToolError,
  type McpServerOptions,
  type ToolAnnotations,
  type ToolContext,
  type ToolDefinition,
} from "./server.ts"
