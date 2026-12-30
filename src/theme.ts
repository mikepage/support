// Light, dark or the system's mode: the browser's choice, kept in localStorage
// and set on <html data-mode>, which Kumo's colours follow. The middleware's
// head script applies it before the first paint; this changes it and follows
// the system while "system" is chosen.
import { useEffect, useSyncExternalStore } from "react"

export const THEMES = ["light", "dark", "system"] as const
export type Theme = (typeof THEMES)[number]

/** Also in middleware/01.session.ts's head script. */
const THEME_KEY = "app:theme"
const media = () => matchMedia("(prefers-color-scheme: dark)")
const listeners = new Set<() => void>()

const read = (): Theme => {
  try {
    const t = localStorage.getItem(THEME_KEY)
    return t === "light" || t === "dark" ? t : "system"
  } catch {
    return "system"
  }
}
const apply = (t: Theme) => {
  document.documentElement.dataset["mode"] = t === "dark" || (t === "system" && media().matches) ? "dark" : "light"
}
const subscribe = (l: () => void) => {
  listeners.add(l)
  return () => void listeners.delete(l)
}

export const setTheme = (t: Theme) => {
  try {
    if (t === "system") localStorage.removeItem(THEME_KEY)
    else localStorage.setItem(THEME_KEY, t)
  } catch {
    // Storage blocked (a private window): the theme holds for this page only.
  }
  apply(t)
  for (const l of listeners) l()
}

/** The chosen theme; "system" on the server. */
export const useTheme = (): Theme => {
  const theme = useSyncExternalStore(subscribe, read, () => "system" as const)
  useEffect(() => {
    const follow = () => apply(read())
    const system = media()
    system.addEventListener("change", follow)
    return () => system.removeEventListener("change", follow)
  }, [])
  return theme
}
