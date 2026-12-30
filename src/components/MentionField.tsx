// A text field where @ offers colleagues to mention (lib/mentions.ts), when
// `people` is given. Arrows and Enter or a click pick one, Escape puts them away.
import { InputArea, cn } from "@cloudflare/kumo"
import { type ComponentProps, type KeyboardEvent, useId, useLayoutEffect, useRef, useState } from "react"
import { mentionAt, type Person } from "../../lib/mentions.ts"
import { useI18n } from "../i18n.ts"
import { Avatar } from "./kit.tsx"

type Props = Omit<ComponentProps<typeof InputArea>, "value" | "onChange" | "defaultValue"> & { people: Person[] | null; value: string; onChange: (value: string) => void }

export default function MentionField({ people, value, onChange, onKeyDown, ...rest }: Props) {
  const { t } = useI18n()
  const listId = `mentions-${useId()}`
  const field = useRef<HTMLTextAreaElement>(null)
  const [typed, setTyped] = useState<ReturnType<typeof mentionAt<Person>>>(null)
  const [active, setActive] = useState(0)
  /** Where the caret goes once a picked name is in the field. */
  const caret = useRef<number | null>(null)
  const list = (people && typed?.people) || []

  useLayoutEffect(() => {
    if (caret.current === null) return
    field.current?.focus()
    field.current?.setSelectionRange(caret.current, caret.current)
    caret.current = null
  }, [value])

  const look = () => {
    const el = field.current
    const found = people && el && el.selectionStart === el.selectionEnd ? mentionAt(el.value, el.selectionStart, people) : null
    if (found?.people.map((p) => p.id).join() !== typed?.people.map((p) => p.id).join()) setActive(0)
    setTyped(found)
  }
  const pick = (name: string) => {
    const el = field.current
    if (!el || !typed) return
    const start = `${el.value.slice(0, typed.from)}@${name} `
    caret.current = start.length
    onChange(start + el.value.slice(el.selectionStart).replace(/^ /, ""))
    setTyped(null)
  }
  /** Before the field's own keys, such as ⌘Enter to send. */
  const keys = (e: KeyboardEvent<HTMLTextAreaElement>) => {
    const count = list.length
    if (!count || e.nativeEvent.isComposing || e.metaKey || e.ctrlKey) return onKeyDown?.(e)
    if (e.key === "ArrowDown") setActive((active + 1) % count)
    else if (e.key === "ArrowUp") setActive((active + count - 1) % count)
    else if (e.key === "Enter" || e.key === "Tab") pick(list[active]!.name)
    else if (e.key === "Escape") setTyped(null)
    else return onKeyDown?.(e)
    e.preventDefault()
    e.stopPropagation()
  }
  return (
    <div className="relative">
      <InputArea
        {...rest}
        ref={field}
        className={cn("w-full", rest.className)}
        value={value}
        onChange={(e) => {
          onChange(e.target.value)
          look()
        }}
        onClick={look}
        onKeyDown={keys}
        onBlur={() => setTyped(null)}
        {...(list.length ? { "aria-controls": listId, "aria-activedescendant": `${listId}-${active}` } : {})}
      />
      {list.length > 0 && (
        <ul id={listId} role="listbox" aria-label={t("reply.mention")} className="absolute top-full left-0 z-30 mt-1 w-64 max-w-full rounded-lg bg-kumo-base p-1 shadow-lg ring ring-kumo-line">
          {list.map((p, i) => (
            <li key={p.id} id={`${listId}-${i}`} role="option" aria-selected={i === active} onMouseDown={(e) => e.preventDefault()} onClick={() => pick(p.name)} className={cn("flex cursor-pointer items-center gap-2 rounded-md px-2 py-1.5", i === active ? "bg-kumo-tint" : "hover:bg-kumo-tint")}>
              <Avatar name={p.name} size="xs" />
              <span className="truncate">{p.name}</span>
            </li>
          ))}
        </ul>
      )}
    </div>
  )
}
