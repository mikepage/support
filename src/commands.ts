// What can be done on the page that is open: once here, and it is in the
// command palette (CommandPalette.tsx, ⌘K), has its key (src/shortcuts.ts) and
// its button's tooltip. A page or component adds its own with useCommands().
import type { Icon } from "@phosphor-icons/react"
import { useEffect, useRef } from "react"
import { useShortcuts } from "./shortcuts.ts"

export interface Command {
  /** Unique on the page. */
  id: string
  label: string
  icon?: Icon
  /** As in KeyboardEvent.key: "e", or "B" for Shift+B. */
  key?: string
  /** It asks something first, in a dialog. */
  dialog?: boolean
  run: () => unknown
}

const sources = new Map<() => Command[], number>()
/** What is open comes first, then its list, then the rest of the app. */
export const allCommands = () => [...sources].sort((a, b) => a[1] - b[1]).flatMap(([get]) => get())

/** Each key by itself: "B" is Shift+B on the keyboard. */
export const keysOf = (key: string) => (/^[A-Z]$/.test(key) ? ["Shift", key] : [/^[a-z]$/.test(key) ? key.toUpperCase() : key])
/** A button's tooltip: its name and its key. */
export const tooltip = (c: Pick<Command, "label" | "key">) => (c.key ? `${c.label} (${keysOf(c.key).join("+")})` : c.label)

/** `rank`: 0 for what is open, 1 for the list next to it, 2 for the whole app. */
export const useCommands = (commands: Command[], rank: 0 | 1 | 2 = 0) => {
  const latest = useRef(commands)
  useEffect(() => void (latest.current = commands))
  useShortcuts((key) => commands.find((c) => c.key === key)?.run)
  useEffect(() => {
    const get = () => latest.current
    sources.set(get, rank)
    return () => void sources.delete(get)
  }, [rank])
}
