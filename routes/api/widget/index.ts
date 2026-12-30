// GET /api/widget?mailbox=&lang=: what the widget needs to show itself: the
// mailbox's name and the texts, in the website's language.
import { defineHandler } from "void"
import { negotiate } from "../../../lib/i18n.ts"
import { i18n, type MessageKey } from "../../../src/messages.ts"

const errors = ["RATE_LIMITED", "CONTINUES_BY_MAIL"] as const
const keys = (Object.keys(i18n.messages) as MessageKey[]).filter((key) => key.startsWith("widget.") && key !== "widget.files")

// The _middleware answers it; without a handler it wouldn't run.
export const OPTIONS = defineHandler((c) => c.body(null, 204))

export const GET = defineHandler((c) => {
  const locale = negotiate(c.req.query("lang") || c.req.header("accept-language"), i18n.locales) ?? "en"
  const t = i18n.translator(locale)
  return {
    name: c.get("widget").mailbox.name,
    lang: locale,
    texts: Object.fromEntries(keys.map((key) => [key.slice("widget.".length), t(key)])),
    /** By how many: a browser can't fill in the plural itself. */
    files: { one: t("widget.files", { count: 1 }), more: t("widget.files", { count: 2 }).replace("2", "#") },
    errors: Object.fromEntries(errors.map((code) => [code, t(`error.${code}`)])),
  }
})
