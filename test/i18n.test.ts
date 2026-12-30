import { Hono } from "hono"
import { describe, expect, it } from "vitest"
import { defineI18n, formatMessage, formatter, negotiate } from "../lib/i18n.ts"

const i18n = defineI18n({
  locale: "en",
  messages: {
    hello: "Hello, {name}",
    contacts: "{count, plural, =0 {No contacts} one {# contact} other {# contacts}}",
    role: "{role, select, owner {Owner} other {Member}}",
    total: "Total: {amount}",
    english: "Only in English",
  },
  translations: {
    nl: { hello: "Hallo, {name}", contacts: "{count, plural, =0 {Geen contacten} one {# contact} other {# contacten}}", role: "{role, select, owner {Eigenaar} other {Lid}}", total: "Totaal: {amount}" },
    "de-CH": { hello: "Grüezi, {name}" },
  },
})

const request = async (headers: Record<string, string>) => {
  const app = new Hono()
  app.get("*", (c) => c.json({ locale: i18n.locale(c), message: i18n.t(c, "hello", { name: "Ann" }) }))
  return (await (await app.request("/", { headers })).json()) as { locale: string; message: string }
}

describe("messages", () => {
  it("fill arguments, plurals and selects", () => {
    const en = i18n.translator("en")
    expect(en("hello", { name: "Ann" })).toBe("Hello, Ann")
    expect([0, 1, 2].map((count) => en("contacts", { count }))).toEqual(["No contacts", "1 contact", "2 contacts"])
    expect(en("role", { role: "owner" })).toBe("Owner")
    expect(en("role", { role: "viewer" })).toBe("Member")
  })

  it("format numbers for the locale", () => {
    expect(i18n.translator("nl")("contacts", { count: 1200 })).toBe("1.200 contacten")
    expect(i18n.translator("en")("total", { amount: 1234.5 })).toBe("Total: 1,234.5")
    expect(formatMessage("nl", "{a} en {b, plural, one {# ding met {a}} other {# dingen}}", { a: "x", b: 1 })).toBe("x en 1 ding met x")
  })

  it("fall back to the source locale, then the key", () => {
    const nl = i18n.translator("nl")
    expect(nl("english")).toBe("Only in English")
    expect(nl("nope" as never)).toBe("nope")
    // An unsupported locale is the source one.
    expect(i18n.translator("fr")("hello", { name: "Ann" })).toBe("Hello, Ann")
    expect(i18n.translator("nl-BE")("hello", { name: "Ann" })).toBe("Hallo, Ann")
  })

  it("lists the keys each translation lacks", () => {
    expect(i18n.missing()).toEqual({ nl: ["english"], "de-CH": ["contacts", "role", "total", "english"] })
  })

  it("leave unbalanced braces alone", () => {
    expect(formatMessage("en", "a {b", { b: 1 })).toBe("a {b")
  })
})

describe("the locale", () => {
  it("follows Accept-Language by preference, by language and by region", () => {
    const locales = ["en", "nl", "de-CH"]
    expect(negotiate("fr-FR,nl;q=0.8,en;q=0.5", locales)).toBe("nl")
    expect(negotiate("en;q=0.2, nl-BE;q=0.9", locales)).toBe("nl")
    expect(negotiate("de-DE", locales)).toBe("de-CH")
    expect(negotiate("fr, *", locales)).toBeNull()
    expect(negotiate("nl;q=0", locales)).toBeNull()
    expect(negotiate(undefined, locales)).toBeNull()
  })

  it("is the cookie, else the browser's, else the source locale", async () => {
    expect(await request({ "accept-language": "nl-NL,nl;q=0.9" })).toEqual({ locale: "nl", message: "Hallo, Ann" })
    expect(await request({ "accept-language": "nl", cookie: "theme=dark; locale=en" })).toEqual({ locale: "en", message: "Hello, Ann" })
    // A cookie naming no supported locale is ignored.
    expect(await request({ "accept-language": "nl", cookie: "locale=xx" })).toMatchObject({ locale: "nl" })
    expect(await request({})).toMatchObject({ locale: "en" })
  })

  it("is set and cleared with a cookie", () => {
    expect(i18n.cookie("nl")).toBe("locale=nl; Path=/; Max-Age=31536000; SameSite=Lax")
    expect(i18n.cookie(null)).toBe("locale=; Path=/; Max-Age=0; SameSite=Lax")
    expect(i18n.override("theme=dark; locale=nl")).toBe("nl")
    expect(i18n.override("locale=")).toBeNull()
    expect(i18n.locales).toEqual(["en", "nl", "de-CH"])
  })
})

describe("formatter", () => {
  it("formats money, dates, relative times and lists for the locale and zone", () => {
    const nl = formatter("nl", { timeZone: "Europe/Amsterdam" })
    // Intl puts a no-break space between the sign and the amount.
    expect(nl.money(123_456)).toBe("€\u00a01.234,56")
    expect(nl.date("2026-10-18")).toBe("18 okt 2026")
    expect(nl.dateTime(Date.UTC(2026, 9, 18, 10, 0))).toBe("18 okt 2026, 12:00")
    expect(nl.relative(Date.now() - 86_400_000)).toBe("gisteren")
    expect(nl.list(["a", "b", "c"])).toBe("a, b en c")
    expect(formatter("en").relative(Date.now())).toBe("now")
  })

  it("formats a YYYY-MM-DD string as that calendar day in any zone", () => {
    for (const timeZone of ["Pacific/Honolulu", "UTC", "Pacific/Kiritimati", undefined])
      expect(formatter("en", { timeZone }).date("2026-10-18", { dateStyle: "full" })).toBe("Sunday, October 18, 2026")
    expect(formatter("nl", { timeZone: "America/New_York" }).dateTime("2026-10-18")).toBe("18 okt 2026, 00:00")
  })
})
