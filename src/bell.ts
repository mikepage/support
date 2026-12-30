// What the reader should look at, once for both bells (the sidebar's and the
// top bar's). It asks every 30 seconds while the page is in view. Opening a
// conversation makes what is about it read.
import { useEffect, useSyncExternalStore } from "react"
import type { listNotifications } from "../lib/notifications.ts"

export type BellState = Awaited<ReturnType<typeof listNotifications>>
export type BellChange = { read?: true | string; mail?: boolean }

// Only ever set in the browser, so the server shares nothing between people.
const empty: BellState = { unread: 0, mail: true, items: [] }
let state = empty
const listeners = new Set<() => void>()
const subscribe = (l: () => void) => {
  listeners.add(l)
  return () => void listeners.delete(l)
}

export const askBell = async (change?: BellChange) => {
  const res = await fetch("/api/notifications", change ? { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(change) } : {}).catch(() => null)
  if (!res?.ok) return
  state = (await res.json()) as BellState
  for (const l of listeners) l()
}

/** For Bell.tsx. */
export const useBell = () => useSyncExternalStore(subscribe, () => state, () => empty)

/** For the layout, once: keeps it up to date. `on` is false for who gets no notifications. */
export const useBellWatch = (path: string, on: boolean) =>
  useEffect(() => {
    if (!on) return
    const look = async () => {
      if (document.visibilityState !== "visible") return
      await askBell()
      const open = /^\/inbox\/([^/]+)$/.exec(path)?.[1]
      if (open && state.unread) await askBell({ read: open })
    }
    const onVisible = () => void look()
    void look()
    const timer = setInterval(onVisible, 30_000)
    document.addEventListener("visibilitychange", onVisible)
    return () => {
      clearInterval(timer)
      document.removeEventListener("visibilitychange", onVisible)
    }
  }, [path, on])
