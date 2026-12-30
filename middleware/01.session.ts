// Pages need a signed-in user: anonymous page views go to /sign-in. Every
// page gets the user's name and role, and its language as shared data
// (useShared() in pages/layout.tsx). Loaders and actions still call
// access.requireRole, so a path missed here fails closed.
import { defineMiddleware } from "void"
import { getSession } from "void/auth"
import { db, sql } from "void/db"
import { signOutPath } from "../lib/cloudflare-access.ts"
import { i18n, type Locale } from "../src/messages.ts"

declare module "void" {
  interface CloudContextVariables {
    shared: {
      user: { name: string; email: string } | null
      /** The user's role (lib/access.ts), null without one. */
      role: string | null
      /** The page's path, for the sidebar's current item. */
      path: string
      /** The browser's time zone (a cookie the head script sets), so dates render the same on the server and after hydration. */
      timeZone: string
      /** The page's language (src/i18n.ts): the user menu's choice, else the browser's. */
      locale: Locale
      /** Whether the sidebar is unfolded (a cookie src/components/Shell.tsx sets). */
      navOpen: boolean
      /** Where the user menu's sign-out goes afterwards. */
      signOut: string
    }
  }
}

const open = ["/sign-in", "/sign-up", "/reset-password"]
const home = "/inbox"

// Not c.redirect(): Void appends the request's query string to its location.
const to = (location: string) => new Response(null, { status: 302, headers: { location } })

// Before the first paint: the theme (src/theme.ts) on <html>, so dark pages
// don't flash light, and the browser's time zone in a cookie for the next
// request's dates.
const head = `try{var t=localStorage.getItem("app:theme");var d=t==="dark"||(t!=="light"&&matchMedia("(prefers-color-scheme: dark)").matches);document.documentElement.dataset.mode=d?"dark":"light"}catch(e){}try{var z=Intl.DateTimeFormat().resolvedOptions().timeZone;if(document.cookie.indexOf("tz="+encodeURIComponent(z))<0)document.cookie="tz="+encodeURIComponent(z)+";path=/;max-age=31536000;samesite=lax"}catch(e){}`

/** The tz cookie when it names a zone Intl knows, else UTC. */
const timeZoneOf = (cookie: string | undefined) => {
  const zone = decodeURIComponent(/(?:^|;\s*)tz=([^;]+)/.exec(cookie ?? "")?.[1] ?? "")
  try {
    return zone ? new Intl.DateTimeFormat("en", { timeZone: zone }).resolvedOptions().timeZone : "UTC"
  } catch {
    return "UTC"
  }
}

export default defineMiddleware(async (c, next) => {
  const path = c.req.path
  // The API, auth, MCP and Void's own endpoints answer for themselves.
  if (path.startsWith("/api/") || path === "/mcp" || path.startsWith("/__") || path.includes(".")) return next()

  const session = getSession()
  const view = c.req.method === "GET" || c.req.method === "HEAD"
  if (!session && view && !open.includes(path)) {
    const back = path + new URL(c.req.url).search
    return to(path === "/" ? "/sign-in" : `/sign-in?next=${encodeURIComponent(back)}`)
  }
  // Signed in already (always, behind Cloudflare Access): on into the app.
  if (session && open.includes(path)) return to(home)

  // Read, not the session's cached copy, so a changed role shows at once.
  // Better Auth's tables aren't in db/schema.ts (Void generates them).
  const role = session ? ((await db.get<{ role: string | null } | undefined>(sql`SELECT role FROM user WHERE id = ${session.user.id}`))?.role ?? null) : null

  const locale = i18n.locale(c)
  c.set("shared", {
    user: session ? { name: session.user.name, email: session.user.email } : null,
    role,
    path,
    navOpen: !/(?:^|;\s*)nav=closed(?:;|$)/.test(c.req.header("cookie") ?? ""),
    timeZone: timeZoneOf(c.req.header("cookie")),
    locale,
    signOut: signOutPath(),
  })
  c.set("headDefaults", { link: [{ rel: "icon", type: "image/svg+xml", href: "/favicon.svg" }], htmlAttrs: { lang: locale }, script: [{ innerHTML: head }] })
  await next()
})
