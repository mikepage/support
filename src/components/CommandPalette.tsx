// ⌘K (Ctrl+K): type to find anything the page can do (src/commands.ts), or a
// conversation. Works while typing too, but not over another dialog.
import { Dialog, cn } from "@cloudflare/kumo"
import { MagnifyingGlassIcon } from "@phosphor-icons/react"
import { useRouter } from "@void/react"
import { type KeyboardEvent as ReactKeyboardEvent, useEffect, useId, useRef, useState } from "react"
import { allCommands, type Command, keysOf } from "../commands.ts"
import { useI18n } from "../i18n.ts"
import { overlayOpen } from "../shortcuts.ts"

const plain = (s: string) => s.normalize("NFD").replace(/\p{M}/gu, "").toLowerCase()

export default function CommandPalette({ open, onOpenChange }: { open: boolean; onOpenChange: (open: boolean) => void }) {
  const { t } = useI18n()
  // On a Mac, Ctrl+K in a text box deletes the rest of the line.
  const now = useRef(open)
  useEffect(() => void (now.current = open))
  useEffect(() => {
    const onShortcut = (e: KeyboardEvent) => {
      const mac = /mac|iphone|ipad/i.test(navigator.platform)
      if (e.key.toLowerCase() !== "k" || e.shiftKey || e.altKey || !(mac ? e.metaKey && !e.ctrlKey : e.ctrlKey && !e.metaKey)) return
      e.preventDefault()
      if (now.current) onOpenChange(false)
      else if (!overlayOpen()) onOpenChange(true)
    }
    addEventListener("keydown", onShortcut)
    return () => removeEventListener("keydown", onShortcut)
  }, [onOpenChange])
  return (
    <Dialog.Root open={open} onOpenChange={onOpenChange}>
      <Dialog size="lg" className="top-[12dvh] flex max-h-[70dvh] translate-y-0 flex-col overflow-hidden p-0">
        <Dialog.Title className="sr-only">{t("palette.title")}</Dialog.Title>
        {open && <Finder onDone={() => onOpenChange(false)} />}
      </Dialog>
    </Dialog.Root>
  )
}

const Finder = ({ onDone }: { onDone: () => void }) => {
  const { t } = useI18n()
  const router = useRouter()
  const id = useId()
  const [text, setText] = useState("")
  const [at, setAt] = useState(0)
  const [commands] = useState(allCommands)
  const list = useRef<HTMLUListElement>(null)

  const words = plain(text).split(/\s+/).filter(Boolean)
  const hits = commands.filter((c) => words.every((w) => plain(c.label).includes(w)))
  const q = text.trim()
  const found: Command[] = q ? [...hits, { id: "search", label: t("palette.search", { text: q }), icon: MagnifyingGlassIcon, run: () => router.visit(`/inbox?${new URLSearchParams({ view: "all", q })}`) }] : hits

  const pick = (command: Command | undefined) => {
    if (!command) return
    // Closed first: what it opens gets the focus.
    onDone()
    setTimeout(() => command.run(), 50)
  }
  const move = (by: number) => found.length && setAt((at + by + found.length) % found.length)
  // Not its result: in some browsers that is a promise.
  useEffect(() => void list.current?.querySelector('[aria-selected="true"]')?.scrollIntoView({ block: "nearest" }), [at])
  const onKey = (e: ReactKeyboardEvent) => {
    if (e.nativeEvent.isComposing) return
    if (e.key === "ArrowDown") move(1)
    else if (e.key === "ArrowUp") move(-1)
    else if (e.key === "Enter") pick(found[at])
    else return
    e.preventDefault()
  }
  return (
    <>
      <div className="flex items-center gap-2.5 border-b border-kumo-hairline px-4">
        <MagnifyingGlassIcon className="shrink-0 text-kumo-subtle" size={18} aria-hidden />
        <input
          type="text"
          role="combobox"
          autoFocus
          autoComplete="off"
          spellCheck={false}
          aria-expanded="true"
          aria-autocomplete="list"
          aria-controls={`${id}-list`}
          aria-activedescendant={found.length ? `${id}-${at}` : undefined}
          aria-label={t("palette.title")}
          placeholder={t("palette.placeholder")}
          className="h-12 min-w-0 flex-1 bg-transparent outline-none placeholder:text-kumo-placeholder"
          value={text}
          onChange={(e) => {
            setText(e.target.value)
            setAt(0)
          }}
          onKeyDown={onKey}
        />
      </div>
      <ul id={`${id}-list`} ref={list} role="listbox" aria-label={t("palette.title")} className="min-h-0 overflow-y-auto p-1.5">
        {found.map((c, i) => (
          <li key={c.id} id={`${id}-${i}`} role="option" aria-selected={i === at} onMouseMove={() => i !== at && setAt(i)} onClick={() => pick(c)} className={cn("flex cursor-pointer items-center gap-2.5 rounded-md px-2.5 py-2", i === at && "bg-kumo-tint")}>
            {c.icon && <c.icon size={16} className="shrink-0 text-kumo-subtle" aria-hidden />}
            <span className="min-w-0 flex-1 truncate">{c.label}</span>
            {c.key && <Keys keys={keysOf(c.key)} />}
          </li>
        ))}
      </ul>
    </>
  )
}

export const Keys = ({ keys }: { keys: string[] }) => (
  <span className="flex shrink-0 items-center gap-1">
    {keys.map((k) => <kbd key={k} className="grid h-5 min-w-5 place-items-center rounded border border-kumo-line bg-kumo-base px-1 font-sans text-xs text-kumo-subtle">{k}</kbd>)}
  </span>
)
