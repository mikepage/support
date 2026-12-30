// "Goes out in 8 seconds. Undo": under a mail that waits (lib/mail/undo.ts).
import { Button } from "@cloudflare/kumo"
import { ArrowCounterClockwiseIcon } from "@phosphor-icons/react"
import { useEffect, useState } from "react"
import type { Undone } from "../../lib/mail/undo.ts"
import { useFailure } from "../failure.ts"
import { useI18n } from "../i18n.ts"
import { useShortcuts } from "../shortcuts.ts"

const seconds = (ms: number) => Math.max(0, Math.ceil(ms / 1000))

export default function UndoSend({ message, onUndone }: { message: { id: string; sendsIn: number | null; canUndo: boolean }; onUndone: (mail: Undone) => void }) {
  const { t } = useI18n()
  const say = useFailure()
  // Counted from here: this computer's clock may differ from the server's.
  const [left, setLeft] = useState(seconds(message.sendsIn ?? 0))
  useEffect(() => {
    const goesAt = Date.now() + (message.sendsIn ?? 0)
    const timer = setInterval(() => setLeft(seconds(goesAt - Date.now())), 250)
    return () => clearInterval(timer)
    // Once: the page's own refresh gives a new count, for the same moment.
  }, [message.id])

  const [pending, setPending] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const undo = async () => {
    if (pending || !message.canUndo) return
    setPending(true)
    setError(null)
    try {
      const res = await fetch(`/api/undo/${message.id}`, { method: "POST" })
      const body: unknown = await res.json()
      if (res.ok) onUndone(body as Undone)
      else setError(say({ body }))
    } catch (failure) {
      setError(say(failure))
    } finally {
      setPending(false)
    }
  }
  useShortcuts((key) => (key === "z" ? undo : undefined))
  return (
    <p className="flex flex-wrap items-center gap-2 text-sm">
      <span className="text-kumo-subtle">{left ? t("undo.in", { seconds: left }) : t("message.sending")}</span>
      {message.canUndo && left > 0 && <Button size="sm" icon={<ArrowCounterClockwiseIcon />} disabled={pending} onClick={() => void undo()}>{t("undo.undo")}</Button>}
      {error && <span role="alert">{error}</span>}
    </p>
  )
}
