// The keys (src/shortcuts.ts), and a way to turn them off: someone who
// dictates or slips on the keyboard would set them off by accident.
import { Checkbox } from "@cloudflare/kumo"
import { type MessageKey, useI18n } from "../i18n.ts"
import { setShortcuts, useShortcutsOn } from "../shortcuts.ts"
import { Keys } from "./CommandPalette.tsx"
import { Modal } from "./kit.tsx"

type Line = [string[], MessageKey]
const reading: Line[] = [[["⌘/Ctrl", "K"], "palette.title"], [["j"], "keys.next"], [["k"], "keys.previous"], [["u"], "keys.list"], [["/"], "keys.search"], [["?"], "keys.help"]]
const writing: Line[] = [
  [["r"], "keys.reply"],
  [["n"], "keys.note"],
  [["⌘/Ctrl", "Enter"], "keys.send"],
  [["⌘/Ctrl", "Shift", "Enter"], "keys.sendClose"],
  [["z"], "keys.undo"],
  [["Esc"], "keys.leave"],
  [["e"], "keys.close"],
  [["s"], "conversation.snooze"],
  [["Shift", "U"], "conversation.unread"],
  [["f"], "forward.title"],
  [["a"], "keys.assign"],
  [["m"], "keys.mine"],
  [["l"], "conversation.addTag"],
  [["Shift", "M"], "merge.open"],
  [["!"], "spam.mark"],
  [["Shift", "B"], "spam.block"],
  [["x"], "keys.pick"],
  [["c"], "keys.compose"],
]
const erasing: Line[] = [[["#"], "erase.open"]]

/** `write`: viewers only read. `erase`: removes someone's data. */
export default function ShortcutsDialog({ open, onClose, write, erase }: { open: boolean; onClose: () => void; write: boolean; erase: boolean }) {
  const { t } = useI18n()
  const on = useShortcutsOn()
  const keys = write ? [...reading.slice(0, 4), ...writing, ...(erase ? erasing : []), ...reading.slice(4)] : reading
  return (
    <Modal open={open} onClose={onClose} title={t("keys.title")} size="xl">
      <dl className="grid gap-x-8 sm:grid-cols-2">
        {keys.map(([combination, what]) => (
          <div key={what} className="flex items-center justify-between gap-3 border-b border-kumo-hairline py-1.5">
            <dt className="order-2"><Keys keys={combination} /></dt>
            <dd>{t(what)}</dd>
          </div>
        ))}
      </dl>
      <Checkbox label={t("keys.on")} checked={on} onCheckedChange={setShortcuts} />
    </Modal>
  )
}
