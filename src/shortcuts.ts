// Single-key shortcuts, as in Gmail and Front: a page says which keys it
// knows, and the "?" dialog (ShortcutsDialog.tsx) lists them and turns them
// off for this browser. They rest while someone types, picks from a menu or
// has a dialog open. A key that is also a command: src/commands.ts.
import { useEffect, useRef, useSyncExternalStore } from "react"

/** What a key does now, if anything. */
type Keys = (key: string) => (() => unknown) | undefined
const active = new Set<Keys>()

const stored = "shortcuts"
const listeners = new Set<() => void>()
const subscribe = (l: () => void) => {
  listeners.add(l)
  return () => void listeners.delete(l)
}
const isOn = () => {
  try {
    return localStorage.getItem(stored) !== "off"
  } catch {
    return true
  }
}
export const useShortcutsOn = () => useSyncExternalStore(subscribe, isOn, () => true)
export const setShortcuts = (on: boolean) => {
  try {
    if (on) localStorage.removeItem(stored)
    else localStorage.setItem(stored, "off")
  } catch {
    // Storage blocked (a private window): they stay on.
  }
  for (const l of listeners) l()
}

/** Whether a dialog or a menu is open. */
export const overlayOpen = () => document.querySelector('[role="dialog"], [role="alertdialog"], [role="menu"], [role="listbox"]') !== null
const typing = (target: EventTarget | null) => target instanceof Element && target.closest('input:not([type="checkbox"]), textarea, select, [contenteditable], [role="combobox"]') !== null

function onKeydown(e: KeyboardEvent) {
  if (e.defaultPrevented || e.metaKey || e.ctrlKey || e.altKey || e.isComposing || !isOn() || typing(e.target) || overlayOpen()) return
  for (const keys of active) {
    const run = keys(e.key)
    if (!run) continue
    // Or the letter lands in the box it opens.
    e.preventDefault()
    run()
    return
  }
}

export const useShortcuts = (keys: Keys) => {
  const latest = useRef(keys)
  useEffect(() => void (latest.current = keys))
  useEffect(() => {
    const mine: Keys = (key) => latest.current(key)
    if (!active.size) addEventListener("keydown", onKeydown)
    active.add(mine)
    return () => {
      active.delete(mine)
      if (!active.size) removeEventListener("keydown", onKeydown)
    }
  }, [])
}
