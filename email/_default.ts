// Received mail: Cloudflare Email Routing hands each one to the Worker, once
// per recipient. An error makes Cloudflare refuse it for now, so the sender's
// server tries again; what was stored the first time is a duplicate then.
import { createMessageProxy, defineEmail, parseEmail, ParseEmailError } from "void/email"
import { isAuthentic } from "../lib/mail/cloudflare.ts"
import { receive } from "../lib/mail/inbound.ts"
import { notifyAnswer } from "../lib/notifications.ts"
import { runRules } from "../lib/rules.ts"

export default defineEmail(async (message) => {
  const raw = new Uint8Array(await new Response(message.raw).arrayBuffer())
  let mail
  try {
    mail = await parseEmail(createMessageProxy({ from: message.from, to: message.to, headers: {}, raw, rawSize: raw.length }).message)
  } catch (error) {
    if (!(error instanceof ParseEmailError)) throw error
    // The same mail again would fail again.
    return message.setReject(error.code === "INBOUND_TOO_LARGE" ? "Message too large" : "Message could not be read")
  }

  const hash = new Uint8Array(await crypto.subtle.digest("SHA-256", raw))
  const fallbackId = `${[...hash].map((b) => b.toString(16).padStart(2, "0")).join("")}@no-message-id`
  const received = await receive({ from: message.from, to: message.to, authentic: isAuthentic(mail), fallbackId }, mail)
  // Before the rules: whoever they give it to hears that instead.
  if (received.result === "stored" && !received.isNew) await notifyAnswer(received.conversationId, received.messageId)
  if (received.result === "stored") await runRules(received.messageId, received.isNew ? "new" : "reply")
  if (received.result === "unknown-mailbox") {
    console.warn(JSON.stringify({ type: "unknown-mailbox", domain: message.to.split("@")[1] }))
    message.setReject("No such address here")
  }
})
