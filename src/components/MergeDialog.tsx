// Puts another conversation of the same customer into this one (lib/triage.ts).
import { action } from "@void/react"
import { useState } from "react"
import type { Props } from "../../pages/inbox/[id].server.ts"
import { useActions } from "../actions.ts"
import { useI18n } from "../i18n.ts"
import { Choice, FormDialog } from "./kit.tsx"

/** Made anew each time it opens. */
export default function MergeDialog({ conversation, onClose }: { conversation: Pick<Props["conversation"], "id" | "mergeable">; onClose: () => void }) {
  const { t, f } = useI18n()
  const { act, refuse, error, pending } = useActions()
  const [from, setFrom] = useState(conversation.mergeable.length === 1 ? conversation.mergeable[0]!.id : "")
  const submit = async () => {
    if (!from) return refuse(t("merge.choose"))
    if (await act(() => action("/inbox/:id?merge", { params: { id: conversation.id }, data: { from } }))) onClose()
  }
  return (
    <FormDialog open onClose={onClose} title={t("merge.title")} submitLabel={t("merge.do")} pending={pending} error={error} onSubmit={() => void submit()}>
      <Choice showLabel label={t("merge.which")} empty={t("merge.choose")} value={from} onChange={setFrom} options={conversation.mergeable.map((c) => ({ value: c.id, label: `${c.subject} (${f.date(c.at, { day: "numeric", month: "short" })})` }))} />
      <p className="text-sm text-kumo-subtle">{t("merge.hint")}</p>
    </FormDialog>
  )
}
