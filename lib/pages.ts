// Small helpers for the pages' loaders and actions.

/**
 * Redirect after an action with a 303: Void's c.redirect() is a 302, which
 * fetch replays with the same PUT or DELETE, and from a named action it
 * appends `?name` to the location.
 */
export const seeOther = (path: string) => new Response(null, { status: 303, headers: { Location: path } })

/** A same-origin path to go back to after signing in. */
export const safeNext = (value: string | undefined) => (value?.startsWith("/") && !value.startsWith("//") ? value : "/inbox")

/**
 * Back to `path`, with the search and view of the page the action was started on. Opening a conversation marks it
 * read before the address bar has changed, so the page next to it counts too: the list, or the one that was open.
 */
export const back = (c: { req: { header(name: string): string | undefined; url: string } }, path: string) => {
  const referer = c.req.header("referer")
  const from = referer && URL.canParse(referer) ? new URL(referer) : null
  return seeOther(from?.origin === new URL(c.req.url).origin && (from.pathname === path || path.startsWith(`${from.pathname}/`) || from.pathname.slice(0, from.pathname.lastIndexOf("/")) === path.slice(0, path.lastIndexOf("/"))) ? path + from.search : path)
}
