// What to do with the conversations picked in the list, in place of the views.
import { Button, Input } from "@cloudflare/kumo"
import { XIcon } from "@phosphor-icons/react"
import { useId, useState } from "react"
import type * as z from "zod"
import type { Inbox } from "../../lib/inbox.ts"
import type { BulkInput } from "../../lib/schemas.ts"
import { useRefresh } from "../actions.ts"
import { useFailure } from "../failure.ts"
import { useI18n } from "../i18n.ts"
import { Alert, Choice, FormDialog, IconButton, MoreMenu } from "./kit.tsx"

export default function BulkBar({ inbox, picked, onPick }: { inbox: Inbox; /** Ids. */ picked: string[]; onPick: (ids: string[]) => void }) {
  const { t } = useI18n()
  const say = useFailure()
  const refresh = useRefresh()
  const id = useId()
  const all = inbox.conversations.map((c) => c.id)
  const status = inbox.view === "closed" || inbox.view === "spam" ? "open" : "closed"

  const [asking, setAsking] = useState<"assign" | "tag" | null>(null)
  const [person, setPerson] = useState("")
  const [tag, setTag] = useState("")
  const [pending, setPending] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const change = async (what: z.input<typeof BulkInput>["change"]) => {
    if (pending) return
    setPending(true)
    setError(null)
    try {
      const res = await fetch("/api/conversations", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ ids: picked, change: what }) })
      if (!res.ok) return setError(say({ body: await res.text() }))
      setAsking(null)
      await refresh()
      onPick([])
    } catch (failure) {
      setError(say(failure))
    } finally {
      setPending(false)
    }
  }
  const ask = (what: "assign" | "tag") => {
    setError(null)
    setPerson("")
    setTag("")
    setAsking(what)
  }
  const dialog = { onClose: () => setAsking(null), submitLabel: t("bulk.do"), pending, error }
  return (
    <div role="group" aria-label={t("bulk.label")} className="flex flex-col gap-2 border-b border-kumo-hairline px-3 py-1.5">
      <div className="flex items-center gap-2">
        <IconButton label={t("bulk.clear")} icon={<XIcon />} onClick={() => onPick([])} />
        <strong role="status" className="min-w-0 flex-1 truncate font-medium">{t("bulk.count", { count: picked.length })}</strong>
        <Button size="sm" variant="primary" disabled={pending} onClick={() => void change({ type: "status", status })}>{t(status === "closed" ? "conversation.close" : inbox.view === "spam" ? "spam.not" : "conversation.reopen")}</Button>
        <MoreMenu
          label={t("bulk.more")}
          variant="secondary"
          items={[
            picked.length < all.length && { label: t("bulk.all", { count: all.length }), onClick: () => onPick(all) },
            { label: t("bulk.assign"), onClick: () => ask("assign") },
            { label: t("bulk.tag"), onClick: () => ask("tag") },
            { label: t("bulk.read"), onClick: () => void change({ type: "unread", unread: false }) },
            { label: t("conversation.unread"), onClick: () => void change({ type: "unread", unread: true }) },
            inbox.view !== "spam" && { label: t("spam.mark"), danger: true, onClick: () => void change({ type: "status", status: "spam" }) },
          ]}
        />
      </div>
      {!asking && <Alert>{error}</Alert>}
      <FormDialog {...dialog} open={asking === "assign"} title={t("bulk.assignTitle", { count: picked.length })} onSubmit={() => void change({ type: "assign", assigneeId: person || null })}>
        <Choice showLabel label={t("conversation.assignee")} empty={t("conversation.nobody")} value={person} onChange={setPerson} options={inbox.people.map((p) => ({ value: p.id, label: p.name }))} />
      </FormDialog>
      <FormDialog {...dialog} open={asking === "tag"} title={t("bulk.tagTitle", { count: picked.length })} disabled={!tag.trim()} onSubmit={() => void change({ type: "tag", tag })}>
        <Input label={t("inbox.tag")} list={`${id}-tags`} maxLength={40} autoComplete="off" value={tag} onChange={(e) => setTag(e.target.value)} />
        <datalist id={`${id}-tags`}>{inbox.tags.map((x) => <option key={x} value={x} />)}</datalist>
      </FormDialog>
    </div>
  )
}
