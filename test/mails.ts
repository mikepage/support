// Received mail, and actions on the pages, for the tests.
import { call, email, rows } from "./harness.ts"

export const crlf = (...lines: string[]) => lines.join("\r\n")
let n = 0
/** A plain mail; a new Message-ID unless given. */
export const mail = (o: { from?: string; subject?: string; text?: string; id?: string | null; headers?: string[] } = {}) =>
  crlf(
    `From: ${o.from ?? "Ada <ada@customer.example>"}`,
    "To: support@example.com",
    `Subject: ${o.subject ?? "Broken heating"}`,
    ...(o.id === null ? [] : [`Message-ID: ${o.id ?? `<m${++n}@customer.example>`}`]),
    ...(o.headers ?? []),
    "Content-Type: text/plain; charset=utf-8",
    "",
    o.text ?? "It is cold.",
  )
/** Delivers a mail, with Cloudflare's verdict on top: SPF passes for the envelope's sender unless told otherwise. What became of it, per recipient. */
export const deliver = async (raw: string | Buffer, o: { to?: string | string[]; from?: string; spf?: string; dkim?: string; dmarc?: string } = {}) => {
  const from = o.from ?? "ada@customer.example"
  const verdict = `Authentication-Results: mx.cloudflare.net; dkim=${o.dkim ?? "none"}; dmarc=${o.dmarc ?? "none"}; spf=${o.spf ?? "pass"} (mx.cloudflare.net: checked; it) smtp.mailfrom=${from}\r\n`
  const results: string[] = []
  for (const to of [o.to ?? "support@in.example.com"].flat()) {
    const count = async () => (await rows("SELECT id FROM messages")).length
    const before = await count()
    const refused = await email(from, to, new Uint8Array(Buffer.concat([Buffer.from(verdict), Buffer.from(raw)])))
    results.push(refused ?? ((await count()) > before ? "stored" : "not stored"))
  }
  return results
}
export const act = (path: string, json: unknown, cookie: string) => call(path, { method: "POST", json, cookie })
export const last = async () => (await rows("SELECT * FROM messages ORDER BY created_at DESC, rowid DESC LIMIT 1"))[0]
