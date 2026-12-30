// Pages' translations: useI18n() gives `t(key, params)` and Intl formatters
// in the page's language (src/messages.ts). middleware/01.session.ts picks
// it per request (the user menu's choice in a cookie, else the browser's
// languages) and shares it with the time zone.
import { useShared } from "@void/react"
import { useMemo } from "react"
import { formatter, type Params } from "../lib/i18n.ts"
import { i18n, type Locale, type MessageKey } from "./messages.ts"

export { i18n, languages, type Locale, type MessageKey } from "./messages.ts"

/** `t(key, params)` and Intl formatters in the request's locale and the browser's time zone. */
export const useI18n = () => {
  // middleware/01.session.ts declares the shared data; this program doesn't include middleware/.
  const { locale, timeZone } = useShared<{ locale: Locale; timeZone: string }>()
  return useMemo(() => {
    const translate = i18n.translator(locale)
    return { locale, t: (key: MessageKey, params?: Params) => translate(key, params), f: formatter(locale, { timeZone }) }
  }, [locale, timeZone])
}
export type T = ReturnType<typeof useI18n>["t"]
