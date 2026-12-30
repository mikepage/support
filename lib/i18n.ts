// Translations for pages and server messages, on Intl.
// Imports nothing, so it runs in the Worker and the browser alike.
//
//   export const i18n = defineI18n({ locale: "en", messages: { hello: "Hello, {name}" }, translations: { nl: { hello: "Hallo, {name}" } } })
//   const locale = i18n.locale(c)                 // cookie, else Accept-Language, else the messages' own locale
//   const t = i18n.translator(locale)
//   t("hello", { name: "Ann" })                   // "Hallo, Ann"
//   i18n.t(c, "hello", { name: "Ann" })           // the same, for a server message
//
// Messages are plain strings with ICU-style arguments: `{name}`, plurals
// (`{count, plural, =0 {none} one {# contact} other {# contacts}}`) and
// selects (`{role, select, owner {Owner} other {Member}}`); numbers in `{n}`
// and `#` are formatted for the locale. A key missing from a locale falls back
// to the messages' own locale, then to the key itself.
//
// The locale is the `locale` cookie when it names a supported one (the
// override: a language menu sets it), else the best match for the browser's
// Accept-Language, else the messages' own locale.

export type Messages = Record<string, string>
export type Params = Record<string, string | number | Date | null | undefined>

/** Formats one message for a locale. Exported for apps that keep their own message tables. */
export const formatMessage = (locale: string, message: string, params: Params = {}): string => {
  const number = new Intl.NumberFormat(locale)
  const show = (value: Params[string]) =>
    value == null ? "" : typeof value === "number" ? number.format(value) : value instanceof Date ? new Intl.DateTimeFormat(locale, { dateStyle: "medium" }).format(value) : value
  let out = ""
  let i = 0
  while (i < message.length) {
    const open = message.indexOf("{", i)
    if (open < 0) break
    out += message.slice(i, open)
    const close = matching(message, open)
    if (close < 0) return out + message.slice(open)
    out += argument(locale, message.slice(open + 1, close), params, show)
    i = close + 1
  }
  return out + message.slice(i)
}

/** The index of the brace closing the one at `open`, or -1. */
const matching = (text: string, open: number) => {
  let depth = 0
  for (let i = open; i < text.length; i++) {
    if (text[i] === "{") depth++
    else if (text[i] === "}" && --depth === 0) return i
  }
  return -1
}

/** `name`, or `name, plural, one {…} other {…}`, or `name, select, a {…} other {…}`. */
const argument = (locale: string, body: string, params: Params, show: (v: Params[string]) => string): string => {
  const [name = "", kind, ...rest] = body.split(",")
  const value = params[name.trim()]
  if (kind === undefined) return show(value)
  const options = branches(rest.join(","))
  const type = kind.trim()
  if (type === "plural") {
    const n = Number(value ?? 0)
    const branch = options[`=${n}`] ?? options[new Intl.PluralRules(locale).select(n)] ?? options["other"] ?? ""
    // `#` is the count, but not inside a nested argument.
    return formatMessage(locale, branch.replace(/#(?![^{]*\})/g, "{__count}"), { ...params, __count: n })
  }
  if (type === "select") return formatMessage(locale, options[String(value)] ?? options["other"] ?? "", params)
  return show(value)
}

/** `one {# item} other {# items}` as `{ one: "# item", other: "# items" }`. */
const branches = (text: string) => {
  const out: Record<string, string> = {}
  let i = 0
  while (i < text.length) {
    const open = text.indexOf("{", i)
    if (open < 0) break
    const close = matching(text, open)
    if (close < 0) break
    out[text.slice(i, open).trim()] = text.slice(open + 1, close)
    i = close + 1
  }
  return out
}

/**
 * The supported locale that best matches an Accept-Language header, in the
 * header's order of preference: the exact tag (`nl-BE`), else its language
 * (`nl`), else another region of that language (`en-US` for `en-GB`). Null
 * when none matches.
 */
export const negotiate = (header: string | null | undefined, locales: readonly string[]): string | null => {
  const wanted = (header ?? "")
    .split(",")
    .map((part, index) => {
      const [tag = "", ...attrs] = part.trim().split(";")
      const q = Number(attrs.find((a) => a.trim().startsWith("q="))?.trim().slice(2) ?? 1)
      return { tag: tag.trim().toLowerCase(), q: Number.isFinite(q) ? q : 0, index }
    })
    .filter((w) => w.tag && w.tag !== "*" && w.q > 0)
    .sort((a, b) => b.q - a.q || a.index - b.index)
  const lower = locales.map((l) => l.toLowerCase())
  for (const { tag } of wanted) {
    const language = tag.split("-")[0]!
    const found = lower.indexOf(tag) >= 0 ? lower.indexOf(tag) : lower.indexOf(language) >= 0 ? lower.indexOf(language) : lower.findIndex((l) => l.split("-")[0] === language)
    if (found >= 0) return locales[found]!
  }
  return null
}

/** Intl formatters for a locale: numbers, money, dates, relative times and lists. */
export const formatter = (locale: string, options: { timeZone?: string } = {}) => {
  const { timeZone } = options
  // A YYYY-MM-DD string is a calendar date, not a moment: midnight UTC,
  // formatted in UTC, is that day wherever the server or browser runs.
  const format = (value: string | number | Date, o: Intl.DateTimeFormatOptions) =>
    typeof value === "string" && value.length === 10
      ? new Intl.DateTimeFormat(locale, { ...o, timeZone: "UTC" }).format(new Date(`${value}T00:00:00Z`))
      : new Intl.DateTimeFormat(locale, { timeZone, ...o }).format(new Date(value))
  return {
    locale,
    number: (n: number, o?: Intl.NumberFormatOptions) => new Intl.NumberFormat(locale, o).format(n),
    /** An amount in cents. */
    money: (cents: number, currency = "EUR", o?: Intl.NumberFormatOptions) => new Intl.NumberFormat(locale, { style: "currency", currency, ...o }).format(cents / 100),
    date: (value: string | number | Date, o: Intl.DateTimeFormatOptions = { dateStyle: "medium" }) => format(value, o),
    dateTime: (value: string | number | Date, o: Intl.DateTimeFormatOptions = { dateStyle: "medium", timeStyle: "short" }) => format(value, o),
    /** "5 days ago", "yesterday", "in 2 hours". */
    relative: (value: number | Date, now: number = Date.now()) => {
      const rtf = new Intl.RelativeTimeFormat(locale, { numeric: "auto" })
      const s = (Number(value) - now) / 1000
      for (const [unit, size] of [["year", 31_536_000], ["month", 2_592_000], ["day", 86_400], ["hour", 3_600], ["minute", 60]] as const)
        if (Math.abs(s) >= size) return rtf.format(Math.round(s / size), unit)
      return rtf.format(0, "second")
    },
    list: (items: string[], o?: Intl.ListFormatOptions) => new Intl.ListFormat(locale, o).format(items),
  }
}

/** What locale() reads from a request: its headers, when it has them. Any Hono or Void context fits. */
export interface LocaleContext {
  /** Its `header(name)` is read when there is one (Hono's and Void's requests have it). */
  req?: object
}

const cookieValue = (cookies: string | undefined, name: string) => {
  for (const pair of (cookies ?? "").split(";")) {
    const [key, ...value] = pair.trim().split("=")
    if (key === name) return decodeURIComponent(value.join("="))
  }
  return null
}

export interface I18nDefinition<S extends string, M extends Messages, L extends string> {
  /** The locale the messages are written in: the default, and the fallback for missing keys. */
  locale: S
  /** The messages by key. Their keys are the keys `t()` takes. */
  messages: M
  /** Other locales, each with some or all of the keys. */
  translations?: Record<L, Partial<Record<keyof M, string>>>
  /** The override cookie's name. Default "locale". */
  cookie?: string
}

export const defineI18n = <const S extends string, const M extends Messages, const L extends string = never>(definition: I18nDefinition<S, M, L>) => {
  type Key = keyof M & string
  type Locale = S | L
  const fallback = definition.locale
  const table = { ...definition.translations, [fallback]: definition.messages } as Record<string, Partial<Record<string, string>>>
  const locales = [fallback, ...Object.keys(definition.translations ?? {})] as Locale[]
  const cookieName = definition.cookie ?? "locale"

  /** A supported locale for a tag, or null: "nl-NL" finds "nl". */
  const supported = (tag: string | null | undefined): Locale | null => (tag ? (negotiate(tag, locales) as Locale | null) : null)

  /** The locale the override cookie names, if it is a supported one: from a Cookie header or `document.cookie`. */
  const override = (cookies: string | null | undefined): Locale | null => supported(cookieValue(cookies ?? undefined, cookieName))

  /** The request's locale: the override cookie, else Accept-Language, else the messages' own locale. */
  const locale = (c: LocaleContext): Locale => {
    const header = (name: string) => (c.req as { header?: (name: string) => string | undefined } | undefined)?.header?.(name)
    return override(header("cookie")) ?? (negotiate(header("accept-language"), locales) as Locale | null) ?? fallback
  }

  /** `t(key, params)` in a locale. */
  const translator = (to: string) => {
    const lang = supported(to) ?? fallback
    return (key: Key, params?: Params) => formatMessage(lang, table[lang]?.[key] ?? table[fallback]?.[key] ?? key, params)
  }

  /** A message in the request's locale: for an error body or a mail. */
  const t = (c: LocaleContext, key: Key, params?: Params) => translator(locale(c))(key, params)

  /**
   * The cookie that sets (or, with null, clears) the override, for
   * `document.cookie` or a Set-Cookie header. A year, the whole site.
   */
  const cookie = (to: Locale | null) => (to ? `${cookieName}=${encodeURIComponent(to)}; Path=/; Max-Age=31536000; SameSite=Lax` : `${cookieName}=; Path=/; Max-Age=0; SameSite=Lax`)

  /** Keys each locale lacks, for a test that keeps the translations complete. */
  const missing = () => Object.fromEntries(locales.slice(1).map((l) => [l, Object.keys(table[fallback]!).filter((k) => table[l]?.[k] === undefined)])) as Record<Locale, Key[]>

  return { locales, defaultLocale: fallback, messages: definition.messages, locale, translator, t, cookie, cookieName, override, supported, missing }
}

export type I18n = ReturnType<typeof defineI18n>
