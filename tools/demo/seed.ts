// Made-up mail for `pnpm dev`, through the Worker's email handler, and a
// stand-in for Cloudflare's sending and Claude, so that nothing is ever
// sent. `pnpm demo` writes the settings it needs to .env, then keeps running
// as that stand-in.
import { appendFileSync, readFileSync } from "node:fs"
import { createServer } from "node:http"

const app = process.env["APP_URL"] ?? "http://localhost:8787"
const port = 8791
const envFile = new URL("../../.env", import.meta.url)

// What is already there stays.
const settings = { MAIL_API_URL: `http://localhost:${port}/send-mail`, AI_API_URL: `http://localhost:${port}/ai`, ASSISTANT: "on", COMPANY_INFO: "on" }
const present = readFileSync(envFile, "utf8")
const missing = Object.entries(settings).filter(([name]) => !new RegExp(`^${name}=`, "m").test(present))
if (missing.length) {
  appendFileSync(envFile, ["", "# pnpm demo", ...missing.map(([name, value]) => `${name}=${value}`), ""].join("\n"))
  console.log("Wrote the demo's settings to .env. Start `pnpm dev` again, then run this once more.")
  process.exit()
}

const deliver = async (to: string, from: string, mail: string) => {
  const res = await fetch(`${app}/cdn-cgi/local/email?${new URLSearchParams({ from, to }).toString()}`, { method: "POST", body: `Authentication-Results: mx.cloudflare.net; spf=pass smtp.mailfrom=${from}\r\n${mail}` })
  console.log(res.status, await res.text())
}

/** What the stand-in for Claude says: it looks at the saved replies first, then hands in the same suggestion each time. */
const suggestion = (request: { messages: unknown[]; tools?: { name: string }[] }) => {
  const use = (name: string, input: object) => ({ content: [{ type: "tool_use", id: `use-${request.messages.length}`, name, input }], stop_reason: "tool_use" })
  // What a company's website says (lib/company-info.ts).
  if (request.tools?.[0]?.name === "save_company") return use("save_company", { name: "Voorbeeldpark", description: "Verhuurt vakantiehuisjes aan zee, voor gezinnen en groepen.", industry: "Vakantiepark", phone: "0113 123 456", city: "Goes", country: "NL" })
  if (request.messages.length === 1) return use("search_saved_replies", { query: "screenshot" })
  return use("propose", { summary: "The calendar on their website starts on the wrong day since this morning. Guests can pick the wrong arrival day, so they want it fixed today.", draft: "Hi,\n\nThanks for letting us know. We are looking into why the calendar starts on Sunday.\n\nCould you send us a screenshot of what you see, and the address of the page?\n\nWe will let you know by [time].", check: ["Fill in when you will answer: nobody has promised a time yet."], tags: ["Calendar"], assignee: "Demo Owner", sources: ["Ask for a screenshot"] })
}

let n = 0
const text = (name: string, address: string, subject: string, body: string, cc?: string) => deliver("support@demo.example", address, [`From: ${name} <${address}>`, "To: support@demo.example", ...(cc ? [`Cc: ${cc}`] : []), `Subject: ${subject}`, `Message-ID: <demo-${++n}@demo.example>`, "Content-Type: text/plain; charset=utf-8", "", body].join("\r\n"))

createServer((req, res) => {
  let body = ""
  req.on("data", (chunk: Buffer) => (body += chunk.toString()))
  req.on("end", () => {
    if (req.method !== "POST") return void res.writeHead(404).end("Only in the demo")
    const request = JSON.parse(body) as { subject: string; to: string; attachments?: unknown[]; messages: unknown[]; tools?: { name: string }[] }
    if (req.url === "/send-mail") console.log(`Not sent: "${request.subject}" to ${request.to}, ${request.attachments?.length ?? 0} files`)
    res.writeHead(200, { "content-type": "application/json" }).end(JSON.stringify(req.url === "/ai" ? suggestion(request) : { messageId: `<demo-sent-${++n}-${Date.now()}@demo.example>` }))
  })
}).listen(port)

// The first account is the owner. Only in this machine's local database.
const login = { name: "Demo Owner", email: "owner@demo.example", password: "demo-inbox-local" }
const json = (path: string, body: object, cookie = "") => fetch(app + path, { method: "POST", redirect: "manual", headers: { "content-type": "application/json", origin: app, cookie }, body: JSON.stringify(body) })
let session = await json("/api/auth/sign-up/email", login)
if (!session.ok) session = await json("/api/auth/sign-in/email", login)
const cookie = session.headers.getSetCookie().map((c) => c.split(";")[0]).join("; ")
await json("/mailboxes?create", { address: "support@demo.example", inboundAddress: "", name: "Demo Support", signature: `<p style="margin:0 0 12px">Kind regards,</p><table cellpadding="0" cellspacing="0" style="font:13px/1.5 Arial,sans-serif;color:#1d2939"><tr><td width="76" valign="top"><div style="width:60px;height:60px;border-radius:30px;background:#1fb6e0;color:#fff;font-weight:bold;line-height:60px;text-align:center">demo</div></td><td><b style="font-size:16px;color:#1fb6e0">Demo Support</b><br>Support - <a href="https://demo.example" style="color:#1fb6e0">demo.example</a><br><br>+31 (0) 00 000 00 00<br>Example street 1<br>1234 AB Example</td></tr></table>` }, cookie)
await json("/replies?create", { title: "Ask for a screenshot", body: "Could you send us a screenshot of what you see?" }, cookie)
console.log(`Sign in as ${login.email}, password ${login.password}`)

await text("Noor de Wit", "noor@parkzon.example.com", "Booking calendar shows the wrong week", "Hi,\r\n\r\nSince this morning the calendar on our website starts on Sunday instead of Saturday. Guests now pick the wrong arrival day.\r\n\r\nCan you look at this today?\r\n\r\nNoor")
await text("Tom Bakker", "tom@bosrand.example.com", "Invoice for November", "Hello,\r\n\r\nCould you send the November invoice again? Our bookkeeper didn't get it.\r\n\r\nTom", "Els Bakker <els@bosrand.example.com>")
await text("Lisa Jansen", "lisa@duinhoeve.example.com", "How do I add a second user?", "We have a new colleague at the front desk. Where do I add their account?")
await text("Mark Visser", "mark@heidehof.example.com", "Photos upload very slowly", "Uploading ten photos takes about five minutes. Is that normal?")
await deliver(
  "support@demo.example",
  "eva@meerzicht.example.com",
  ["From: Eva Smit <eva@meerzicht.example.com>", "Subject: New logo for the website", "Message-ID: <demo-html@demo.example>", "MIME-Version: 1.0", 'Content-Type: multipart/mixed; boundary="x"', "", "--x", "Content-Type: text/html; charset=utf-8", "", '<div style="font-family:Georgia"><h2 style="color:#0a7d5a">Our new logo</h2><p>Dear team,</p><p>Please find our <b>new logo</b> attached. Could you place it on the website this week?</p><img src="https://example.com/banner.png" width="400"><p>Kind regards,<br>Eva Smit</p></div>', "--x", 'Content-Type: image/svg+xml; name="logo.svg"', 'Content-Disposition: attachment; filename="logo.svg"', "", "<svg xmlns='http://www.w3.org/2000/svg'/>", "--x--", ""].join("\r\n"),
)
console.log("Standing in for Cloudflare's sending and Claude. Ctrl+C stops it.")
