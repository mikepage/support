// The gate of the chat widget's routes: the only ones a stranger's browser may
// call, from another website and without signing in. Before a route runs:
//
// 1. a limit per IP address, stricter for requests that write;
// 2. ?mailbox= names a mailbox whose list has the website (the browser's
//    Origin header). A browser can't lie about that; a script outside a
//    browser can, which the limits and the visitor's token are for;
// 3. a small body.
//
// CORS lets the website read the answer. No cookies: a visitor's token is in
// the Authorization header (lib/widget.ts).
import { defineMiddleware } from "void"
import type { mailboxes } from "../../../db/schema.ts"
import { mailboxFor } from "../../../lib/widget.ts"

declare module "void" {
  interface CloudContextVariables {
    widget: { mailbox: typeof mailboxes.$inferSelect; website: string }
  }
}

const largestBody = 32 * 1024

/** One network's address: an IPv6 customer has a whole /64 to pick from. */
const network = (ip: string) => {
  if (!ip.includes(":")) return ip
  const [head = "", tail] = ip.split("::")
  const left = head.split(":").filter(Boolean)
  const right = tail?.split(":").filter(Boolean) ?? []
  const all = tail === undefined ? left : [...left, ...Array<string>(Math.max(0, 8 - left.length - right.length)).fill("0"), ...right]
  return all.slice(0, 4).join(":")
}

const refuse = (status: number, error: string, code: string) => Response.json({ error, code }, { status })

export default defineMiddleware(async (c, next) => {
  const website = c.req.header("origin") ?? ""
  const headers = (more: Record<string, string> = {}) => {
    for (const [name, value] of Object.entries({ "access-control-allow-origin": website, vary: "Origin", "cache-control": "no-store", ...more })) c.res.headers.set(name, value)
  }
  const writes = c.req.method === "POST"

  const key = network(c.req.header("cf-connecting-ip") ?? "unknown")
  const { success } = await (writes ? c.env.WIDGET_SEND_LIMITER : c.env.WIDGET_LIMITER).limit({ key })
  if (!success) {
    // Readable by any website, so the widget can say what is wrong. It tells nothing about the mailbox.
    c.res = refuse(429, "Too many requests", "RATE_LIMITED")
    return headers({ "retry-after": "60" })
  }

  const mailbox = website ? await mailboxFor(c.req.query("mailbox") ?? "", website) : null
  if (!mailbox) return refuse(403, "This website can't use this chat", "WEBSITE_NOT_ALLOWED")

  if (c.req.method === "OPTIONS") {
    c.res = new Response(null, { status: 204 })
    return headers({ "access-control-allow-methods": "GET, POST", "access-control-allow-headers": "authorization, content-type", "access-control-max-age": "3600" })
  }
  // Without a length it could be any size.
  if (writes && !(Number(c.req.header("content-length") ?? NaN) <= largestBody)) c.res = refuse(413, "Too large", "TOO_LARGE")
  else {
    c.set("widget", { mailbox, website })
    await next()
  }
  headers()
})
