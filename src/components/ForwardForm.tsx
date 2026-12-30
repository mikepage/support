// Sends one mail of a conversation on to someone else, in the box under it
// (ReplyBox.tsx). What is typed is kept in this browser tab, apart from the
// answer: that one is for the customer.
import { Button, Checkbox, Input, InputArea } from "@cloudflare/kumo"
import { UserPlusIcon } from "@phosphor-icons/react"
import { action } from "@void/react"
import { type FormEvent, type KeyboardEvent, type Ref, useEffect, useImperativeHandle, useRef, useState } from "react"
import { flushSync } from "react-dom"
import { parseAddresses } from "../../lib/mail/recipients.ts"
import type { Undone } from "../../lib/mail/undo.ts"
import type { Props } from "../../pages/inbox/[id].server.ts"
import { useActions } from "../actions.ts"
import { useCopies } from "../copies.ts"
import { useI18n } from "../i18n.ts"
import { Alert } from "./kit.tsx"
import { CopyFields, SignatureBlock } from "./mail-parts.tsx"
import type { Message } from "./MessageCard.tsx"

export interface ForwardHandle {
  /** `back`: one that was taken back, to go on with. Else what was typed stays, also for another mail. */
  start: (message: Message, back?: Undone) => void
}
interface Draft {
  id: string
  to: string
  cc: string
  bcc: string
  text: string
  withFiles: boolean
  signed?: boolean
}
const blank = { id: null as string | null, to: "", text: "", withFiles: true, signed: true }

/** `onResume`: there is one half written. */
export default function ForwardForm({ conversation, onSent, onResume, hidden, ref }: { conversation: Props["conversation"]; onSent: () => void; onResume: () => void; hidden: boolean; ref: Ref<ForwardHandle> }) {
  const { t, f } = useI18n()
  const { act, refuse, clear, error, pending } = useActions()
  const [data, setData] = useState(blank)
  const { id, to, text, withFiles, signed } = data
  const copies = useCopies()
  const message = conversation.messages.find((m) => m.id === id)
  const files = message?.files.filter((x) => !x.contentId) ?? []
  const form = useRef<HTMLFormElement>(null)

  useImperativeHandle(ref, () => ({
    start: (chosen, back) => {
      flushSync(() => {
        clear()
        setData(back ? { id: chosen.id, to: back.to, text: back.text, withFiles: back.withFiles, signed: back.signed } : { ...data, id: chosen.id })
        if (back) copies.fill(back.cc, back.bcc)
      })
      form.current?.querySelector<HTMLElement>(back?.to || to ? "textarea" : "input")?.focus()
    },
  }))

  // The draft, in this tab only. The page makes a new box per conversation.
  const draftKey = `forward:${conversation.id}`
  const ready = useRef(false)
  useEffect(() => {
    const saved = sessionStorage.getItem(draftKey)
    if (!saved) return
    const draft = JSON.parse(saved) as Draft
    if (!conversation.messages.some((m) => m.id === draft.id)) return
    setData({ id: draft.id, to: draft.to, text: draft.text, withFiles: draft.withFiles, signed: draft.signed ?? true })
    copies.setCc(draft.cc)
    copies.setBcc(draft.bcc)
    copies.setShown(Boolean(draft.cc || draft.bcc))
    onResume()
    // Once, when the box is made.
  }, [])
  const { cc, bcc } = copies
  useEffect(() => {
    // Not before the kept one is read.
    if (!ready.current) return void (ready.current = true)
    if (to || text || cc || bcc) sessionStorage.setItem(draftKey, JSON.stringify({ id, to, cc, bcc, text, withFiles, signed }))
    else sessionStorage.removeItem(draftKey)
  }, [draftKey, id, to, cc, bcc, text, withFiles, signed])

  const submit = async (e?: FormEvent) => {
    e?.preventDefault()
    if (pending || !message) return
    const { addresses: people, wrong } = parseAddresses(to)
    const problem = !people.length ? t("forward.nobody") : wrong ? t("copies.wrong", { address: wrong }) : people.length > 1 ? t("forward.one") : copies.problem()
    if (problem) return refuse(problem)
    const body = { id: message.id, to: people[0]!, ...copies.addresses, text, files: withFiles, hold: true, signed }
    if (!(await act(() => action("/inbox/:id?forward", { params: { id: conversation.id }, data: body })))) return
    setData(blank)
    copies.fill([])
    onSent()
  }
  const onKey = (e: KeyboardEvent) => {
    if (e.key === "Enter" && (e.metaKey || e.ctrlKey)) {
      e.preventDefault()
      void submit()
    } else if (e.key === "Escape") (e.target as HTMLElement).blur() // back to the shortcuts
  }
  return (
    <form ref={form} hidden={hidden} noValidate className="flex flex-col gap-3 [&[hidden]]:hidden" onSubmit={(e) => void submit(e)} onKeyDown={onKey}>
      <Alert>{error}</Alert>
      <Input size="sm" label={t("reply.to")} autoComplete="off" inputMode="email" placeholder={t("forward.example")} value={to} onChange={(e) => setData({ ...data, to: e.target.value })} />
      {copies.shown && <CopyFields copies={copies} />}
      <InputArea rows={3} className="w-full" aria-label={t("forward.text")} placeholder={t("forward.text")} value={text} onChange={(e) => setData({ ...data, text: e.target.value })} />
      <SignatureBlock text={conversation.mailbox.signature} html={conversation.mailbox.signatureHtml} signed={signed} onChange={(yes) => setData({ ...data, signed: yes })} />
      {message && <p className="text-sm text-kumo-subtle">{t("message.forwardedMail", { author: message.author ?? "?", when: f.dateTime(message.at) })}</p>}
      {message?.text && <div tabIndex={0} className="max-h-40 overflow-y-auto border-l-2 border-kumo-line pl-3 text-sm whitespace-pre-wrap text-kumo-subtle">{message.text}</div>}
      {files.length > 0 && <Checkbox label={t("forward.files", { names: files.map((x) => x.filename).join(", ") })} checked={withFiles} onCheckedChange={(yes) => setData({ ...data, withFiles: yes })} />}
      <div className="flex flex-wrap items-center gap-2">
        {!copies.shown && <Button size="sm" icon={<UserPlusIcon />} onClick={() => copies.setShown(true)}>{t("copies.add")}</Button>}
        <span className="min-w-40 flex-1 text-sm text-kumo-subtle">{t("forward.hint")}</span>
        <Button type="submit" variant="primary" size="sm" disabled={pending || !message}>{t("forward.send")}</Button>
      </div>
    </form>
  )
}
