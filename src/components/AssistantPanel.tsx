// Above the answer box: what the assistant suggests. Nothing happens with it
// until someone clicks.
import { Button, Input } from "@cloudflare/kumo"
import { PlusIcon } from "@phosphor-icons/react"
import { action } from "@void/react"
import { useEffect, useRef, useState } from "react"
import type { Suggestion } from "../../lib/assistant.ts"
import type { Props } from "../../pages/inbox/[id].server.ts"
import { useActions } from "../actions.ts"
import { useFailure } from "../failure.ts"
import { useI18n } from "../i18n.ts"
import { Alert } from "./kit.tsx"

export default function AssistantPanel({ conversation, text, onUse }: { conversation: Props["conversation"]; text: string; onUse: (draft: string) => void }) {
  const { t } = useI18n()
  const say = useFailure()
  const { act, refuse, clear, error } = useActions()
  const [instruction, setInstruction] = useState("")
  const [suggestion, setSuggestion] = useState<Suggestion | null>(null)
  const [pending, setPending] = useState(false)
  const abort = useRef<AbortController | null>(null)
  useEffect(() => () => abort.current?.abort(), [])

  const ask = async () => {
    if (pending) return
    const { signal } = (abort.current = new AbortController())
    setPending(true)
    clear()
    try {
      const res = await fetch(`/api/assistant/${conversation.id}`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ instruction, draft: text || (suggestion?.draft ?? "") }), signal })
      const body: unknown = await res.json()
      if (res.ok) {
        setSuggestion(body as Suggestion)
        setInstruction("")
      } else refuse(say({ body }))
    } catch (failure) {
      if (signal.aborted) return
      refuse(say(failure))
    }
    setPending(false)
  }
  const params = { id: conversation.id }
  const newTags = suggestion?.tags.filter((tag) => !conversation.tags.includes(tag)) ?? []
  const assignee = suggestion?.assignee && suggestion.assignee.id !== conversation.assigneeId ? suggestion.assignee : null
  return (
    <section aria-label={t("assistant.title")} className="flex flex-col gap-3 rounded-lg bg-kumo-recessed p-3 text-sm">
      <Alert>{error}</Alert>
      {suggestion && (
        <>
          <div tabIndex={0} aria-live="polite" className="flex max-h-72 flex-col gap-2 overflow-y-auto">
            <p>{suggestion.summary}</p>
            <p className="rounded-md bg-kumo-base p-3 whitespace-pre-wrap ring ring-kumo-line">{suggestion.draft}</p>
            {suggestion.check.length > 0 && (
              <div>
                <strong>{t("assistant.check")}</strong>
                <ul className="list-disc pl-5">{suggestion.check.map((x, i) => <li key={i}>{x}</li>)}</ul>
              </div>
            )}
            {suggestion.sources.length > 0 && <p className="text-kumo-subtle">{t("assistant.sources", { list: suggestion.sources.join(", ") })}</p>}
          </div>
          <div className="flex flex-wrap gap-2">
            <Button variant="primary" size="sm" onClick={() => onUse(suggestion.draft)}>{t(text.trim() ? "assistant.replace" : "assistant.use")}</Button>
            {newTags.map((tag) => <Button key={tag} size="sm" icon={<PlusIcon />} onClick={() => void act(() => action("/inbox/:id?tag", { params, data: { tag } }))}>{t("assistant.tag", { tag })}</Button>)}
            {assignee && <Button size="sm" onClick={() => void act(() => action("/inbox/:id?assign", { params, data: { assigneeId: assignee.id } }))}>{t("assistant.assign", { name: assignee.name })}</Button>}
          </div>
        </>
      )}
      <div className="flex gap-2">
        <Input
          size="sm"
          className="min-w-0 flex-1"
          maxLength={2000}
          aria-label={t("assistant.instruction")}
          placeholder={t(suggestion ? "assistant.change" : "assistant.instruction")}
          value={instruction}
          onChange={(e) => setInstruction(e.target.value)}
          onKeyDown={(e) => {
            if (e.key !== "Enter" || e.nativeEvent.isComposing) return
            // Not the form around it: that sends the mail.
            e.preventDefault()
            void ask()
          }}
        />
        <Button size="sm" variant={suggestion ? "secondary" : "primary"} disabled={pending} onClick={() => void ask()}>{t(pending ? "assistant.busy" : suggestion ? "assistant.again" : "assistant.ask")}</Button>
      </div>
      <p className="text-kumo-subtle">{t("assistant.hint")}</p>
    </section>
  )
}
