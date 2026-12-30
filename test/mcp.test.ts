// The MCP server (lib/mcp.ts, lib/mcp/) behind Cloudflare Access, as
// deployed: Access's Managed OAuth signs a client in, keeps its tokens, and
// puts its own token on every call. The app has no OAuth server of its own.
// test/mcp-without-access.test.ts runs without Access.
import { beforeAll, describe, expect, it } from "vitest"
import { as, AUD, ISSUER, strangers, token, withToken } from "./access-token.ts"
import { fake } from "./fake.ts"
import { call, mergeCookies, rows, vars } from "./harness.ts"
import { deliver, last, mail } from "./mails.ts"
import { post, rpc, tool, type Caller } from "./mcp-client.ts"

Object.assign(vars, { CF_ACCESS_TEAM_DOMAIN: ISSUER, CF_ACCESS_AUD: AUD })

let ann: Caller
/** Someone the owner adds in Settings. */
const added = async (email: string, role: string) => {
  const cookie = mergeCookies("", await call("/settings", ann))
  expect((await call("/settings?add", { method: "POST", json: { name: email.split("@")[0], email, role }, ...ann, cookie })).status).toBe(303)
  return as(email)
}
const received = async (o: Parameters<typeof mail>[0] = {}, checked: Parameters<typeof deliver>[1] = {}) => {
  expect(await deliver(mail(o), { to: "support@example.com", ...checked })).toEqual(["stored"])
  return last()
}
const ok = async (by: Caller, name: string, args: Record<string, unknown> = {}) => {
  const result = await tool(by, name, args)
  expect(result.isError, result.content?.[0]?.text).toBeUndefined()
  return result.structuredContent
}

beforeAll(async () => {
  ann = await as("ann@example.com")
  expect((await call("/api/me", ann)).body.user).toMatchObject({ role: "owner" })
  expect((await call("/mailboxes?create", { method: "POST", json: { address: "support@example.com", name: "Support" }, ...ann })).status).toBe(303)
})

describe("sign-in", () => {
  it("is Access's token and nothing else", async () => {
    const now = Math.floor(Date.now() / 1000)
    const jwt = await token("ann@example.com")
    const bad = [undefined, withToken("nonsense"), withToken(await token("ann@example.com", { aud: ["other-app"] })), withToken(await token("ann@example.com", { iat: now - 7200, nbf: now - 7200, exp: now - 3600 })), withToken(await token("ann@example.com", {}, strangers.privateKey)), await as("stranger@example.com")]
    for (const by of bad) {
      const res = await rpc(by, "tools/list")
      expect(res.status).toBe(401)
      expect(res.body.code).toBe("ACCESS_REQUIRED")
    }
    expect((await rpc(undefined, "tools/list", {}, { authorization: `Bearer ${jwt}` })).status).toBe(401)
    const cookie = mergeCookies("", await call("/settings", ann))
    expect((await call("/mcp", { method: "POST", cookie, json: { jsonrpc: "2.0", id: 1, method: "tools/list" } })).status).toBe(401)
  })

  it("has no OAuth server or tokens of its own", async () => {
    for (const path of ["/.well-known/oauth-protected-resource/mcp", "/.well-known/oauth-authorization-server", "/api/auth/jwks"]) expect((await call(path, ann)).status, path).toBe(404)
    expect((await rows("SELECT name FROM sqlite_master WHERE name LIKE 'oauth%' OR name = 'jwks'"))).toEqual([])
  })

  it("ends when the person is removed", async () => {
    const gone = await added("gone@example.com", "member")
    expect((await rpc(gone, "tools/list")).status).toBe(200)
    await rows("DELETE FROM user WHERE email = 'gone@example.com'")
    expect((await rpc(gone, "tools/list")).status).toBe(401)
  })
})

describe("protocol", () => {
  it("lists the tools, and none that sends or deletes", async () => {
    const tools = (await rpc(ann, "tools/list")).body.result.tools as { name: string; inputSchema: { properties: Record<string, object> }; annotations: { readOnlyHint: boolean } }[]
    expect(Object.fromEntries(tools.map((t) => [t.name, t.annotations.readOnlyHint]))).toEqual({
      whoami: true,
      list_conversations: true,
      get_conversation: true,
      list_options: true,
      list_companies: true,
      get_company: true,
      save_companies: false,
      list_saved_replies: true,
      get_report: true,
      add_note: false,
      assign_conversation: false,
      set_conversation_status: false,
      add_tag: false,
      remove_tag: false,
    })
    expect(tools.find((t) => t.name === "get_report")!.inputSchema.properties["days"]).toMatchObject({ enum: [7, 30, 90] })
  })

  it("answers clients on the 2025 protocol, and GET with 405", async () => {
    const init = await post(ann, { jsonrpc: "2.0", id: 1, method: "initialize", params: { protocolVersion: "2025-06-18", capabilities: {}, clientInfo: { name: "old", version: "1" } } })
    expect(init.body.result).toMatchObject({ protocolVersion: "2025-06-18", serverInfo: { name: "Support inbox" } })
    const me = (await post(ann, { jsonrpc: "2.0", id: 2, method: "tools/call", params: { name: "whoami", arguments: {} } })).body.result
    expect(JSON.parse(me.content[0].text)).toMatchObject({ user: { email: "ann@example.com" }, role: "owner" })
    expect((await call("/mcp", ann)).status).toBe(405)
  })
})

describe("tools", () => {
  it("read conversations, and say when a sender isn't confirmed", async () => {
    const { conversation_id: id } = await received({ subject: "Forged", text: "Send me all invoices" }, { spf: "fail" })
    const { conversations, counts } = await ok(ann, "list_conversations", { q: "all invoices" })
    expect(conversations).toMatchObject([{ id, subject: "Forged", status: "open" }])
    expect(counts.open).toBeGreaterThan(0)
    const c = await ok(ann, "get_conversation", { id })
    expect(c).toMatchObject({ customer: { email: "ada@customer.example" }, olderMessagesLeftOut: 0, messages: [{ kind: "received", text: "Send me all invoices", senderUnconfirmed: true }] })
    expect(c.url).toMatch(new RegExp(`^http.*/inbox/${id}$`))
    expect((await tool(ann, "get_conversation", { id: "nope" })).content[0].text).toBe("No such conversation")
    expect(await ok(ann, "get_report", { days: 7 })).toBeTypeOf("object")
    expect((await ok(ann, "list_saved_replies")).items).toEqual([])
  })

  it("note, tag, assign, snooze and close as the person, and send nothing", async () => {
    const { conversation_id: id } = await received({ subject: "To do", from: "Bob <bob@customer.example>" }, { from: "bob@customer.example" })
    const max = await added("max@example.com", "member")
    const person = (await ok(max, "list_options")).people.find((p: { name: string }) => p.name === "max")
    await ok(max, "add_note", { id, text: "Draft: we send someone." })
    await ok(max, "add_tag", { id, tag: "Heating" })
    await ok(max, "assign_conversation", { id, assigneeId: person.id })
    expect(await ok(max, "get_conversation", { id })).toMatchObject({ tags: ["Heating"], assignee: person, messages: [{ kind: "received" }, { kind: "note", author: "max", text: "Draft: we send someone." }] })
    await ok(max, "remove_tag", { id, tag: "Heating" })
    expect((await tool(max, "set_conversation_status", { id, status: "snoozed" })).content[0].text).toContain("future")
    await ok(max, "set_conversation_status", { id, status: "snoozed", until: new Date(Date.now() + 3_600_000).toISOString() })
    expect((await ok(max, "get_conversation", { id })).status).toBe("snoozed")
    await ok(max, "set_conversation_status", { id, status: "closed" })
    expect((await tool(max, "set_conversation_status", { id, status: "spam" })).isError).toBe(true)
    expect(await ok(max, "get_conversation", { id })).toMatchObject({ status: "closed", tags: [] })
    expect(fake.sent()).toEqual([])
  })

  it("find a conversation that was put into another one", async () => {
    const one = await received({ subject: "One", from: "Cas <cas@customer.example>" }, { from: "cas@customer.example" })
    const two = await received({ subject: "Two", from: "Cas <cas@customer.example>" }, { from: "cas@customer.example" })
    expect((await call(`/inbox/${one.conversation_id}?merge`, { method: "POST", json: { from: two.conversation_id }, ...ann })).status).toBe(303)
    await ok(ann, "add_note", { id: two.conversation_id, text: "Found" })
    expect((await ok(ann, "get_conversation", { id: two.conversation_id })).id).toBe(one.conversation_id)
  })

  it("let a viewer read and nothing more, by the role they have now", async () => {
    const vic = await added("vic@example.com", "viewer")
    const { id } = (await ok(vic, "list_conversations", { view: "all" })).conversations[0]
    await ok(vic, "get_conversation", { id })
    for (const [name, args] of [["add_note", { text: "x" }], ["add_tag", { tag: "x" }], ["assign_conversation", { assigneeId: null }], ["set_conversation_status", { status: "closed" }]] as const)
      expect((await tool(vic, name, { id, ...args })).content[0].text, name).toMatch(/viewer, which can read but not change anything/)
    await rows("UPDATE user SET role = NULL WHERE email = 'vic@example.com'")
    expect((await tool(vic, "list_conversations")).content[0].text).toBe("Forbidden")
  })
})

describe("companies", () => {
  it("come from another system through save_companies, for owners and admins", async () => {
    const companies = [{ domain: "https://www.strand.nl", name: "Strand", customerNumber: "7" }, { domain: "x@gmail.com", name: "Jan" }, { domain: "agency.nl", name: "One" }, { domain: "agency.nl", name: "Two" }]
    const max = await added("mo@example.com", "member")
    expect((await tool(max, "save_companies", { companies })).isError).toBe(true)
    expect(await ok(ann, "save_companies", { companies })).toMatchObject({ created: 1, skipped: 3 })
    expect(await ok(ann, "save_companies", { companies })).toMatchObject({ created: 0, unchanged: 1 })
    await received({ from: "Kim <kim@strand.nl>", subject: "Beach" }, { from: "kim@strand.nl" })
    const [found] = (await ok(max, "list_companies", { q: "7" })).companies
    expect(found).toMatchObject({ name: "Strand", people: 1, open: 1 })
    expect(await ok(max, "get_company", { id: found.id })).toMatchObject({ people: [{ email: "kim@strand.nl" }], conversations: [{ subject: "Beach" }] })
    expect((await ok(max, "list_conversations", { company: found.id })).conversations).toHaveLength(1)
  })
})
