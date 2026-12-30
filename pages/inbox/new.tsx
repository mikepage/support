// A new mail, next to the list. What is typed is kept in this browser tab, so
// looking something up loses nothing; a mail that was taken back
// (lib/mail/undo.ts) comes back in the same way.
import { Button, cn } from "@cloudflare/kumo"
import { TrashIcon, XIcon } from "@phosphor-icons/react"
import { action, useRouter } from "@void/react"
import { type ComponentProps, type FormEvent, type KeyboardEvent, type ReactNode, useEffect, useId, useRef, useState } from "react"
import { flushSync } from "react-dom"
import { useActions } from "../../src/actions.ts"
import { tooltip } from "../../src/commands.ts"
import InboxFrame from "../../src/components/InboxFrame.tsx"
import { Alert, Choice, IconButton } from "../../src/components/kit.tsx"
import { SignatureBlock } from "../../src/components/mail-parts.tsx"
import { type Draft, draftKey } from "../../src/compose.ts"
import { useCopies } from "../../src/copies.ts"
import { useI18n } from "../../src/i18n.ts"
import type { Props } from "./new.server.ts"

export default function NewMail(props: Props) {
  const { inbox } = props
  return <InboxFrame inbox={inbox} composing={inbox.mailboxes.length > 0}>{(back) => <Compose {...props} back={back} />}</InboxFrame>
}

/** One line at the top of the mail: what it is, what is typed, and room at the end for a button. The line itself is the field, without a box around it. */
const Line = ({ label, error, field, children, ...input }: { label: string; error?: string | undefined; field?: ReactNode; children?: ReactNode } & ComponentProps<"input">) => {
  const id = useId()
  return (
    <div className={cn("flex min-h-11 flex-wrap items-center gap-2 border-b border-kumo-hairline focus-within:border-kumo-brand", error && "border-kumo-danger")}>
      {field ? <span className="w-20 shrink-0 text-kumo-subtle">{label}</span> : <label htmlFor={id} className="w-20 shrink-0 text-kumo-subtle">{label}</label>}
      {field ?? <input id={id} type="text" autoComplete="off" className="h-10 min-w-0 flex-1 bg-transparent outline-none placeholder:text-kumo-placeholder" aria-invalid={error ? true : undefined} aria-describedby={error ? `${id}-error` : undefined} {...input} />}
      {children}
      {error && <p id={`${id}-error`} className="w-full pb-2 pl-22 text-sm text-kumo-danger">{error}</p>}
    </div>
  )
}

const Compose = ({ inbox, signatures, back }: Props & { back: string }) => {
  const { t } = useI18n()
  const router = useRouter()
  const { act, refuse, error, formError, errors, pending } = useActions()
  const { mailboxes } = inbox
  const [mail, setMail] = useState({ mailboxId: (mailboxes.find((b) => b.id === inbox.mailbox) ?? mailboxes[0])?.id ?? "", to: "", subject: "", text: "", signed: true })
  const copies = useCopies()
  const signature = signatures.find((x) => x.mailboxId === mail.mailboxId)
  /** Cc and Bcc get a line once asked for, or when a kept mail has them. */
  const [lines, setLines] = useState({ cc: false, bcc: false })
  const form = useRef<HTMLFormElement>(null)
  const add = (line: "cc" | "bcc") => {
    flushSync(() => setLines({ ...lines, [line]: true }))
    form.current?.querySelector<HTMLInputElement>(`input[name="${line}"]`)?.focus()
  }

  const done = useRef(false)
  const read = useRef(false)
  useEffect(() => {
    const kept = sessionStorage.getItem(draftKey)
    const draft = kept ? (JSON.parse(kept) as Draft) : null
    if (draft) {
      setMail({ mailboxId: mailboxes.some((b) => b.id === draft.mailboxId) ? draft.mailboxId : mail.mailboxId, to: draft.to, subject: draft.subject, text: draft.text, signed: draft.signed })
      copies.fill(draft.cc, draft.bcc)
      setLines({ cc: draft.cc.length > 0, bcc: draft.bcc.length > 0 })
    }
    form.current?.querySelector<HTMLElement>(draft?.to ? "textarea" : 'input[name="to"]')?.focus()
    // Once, when the page opens.
  }, [])
  const { cc, bcc } = copies
  useEffect(() => {
    // Not before the kept one is read, nor after it is sent.
    if (!read.current) return void (read.current = true)
    if (done.current) return
    const draft: Draft = { ...mail, ...copies.addresses }
    if (mail.to || mail.subject || mail.text || draft.cc.length || draft.bcc.length) sessionStorage.setItem(draftKey, JSON.stringify(draft))
    else sessionStorage.removeItem(draftKey)
  }, [mail, cc, bcc])
  const forget = () => {
    done.current = true
    sessionStorage.removeItem(draftKey)
  }

  const send = async (e?: FormEvent) => {
    e?.preventDefault()
    if (pending) return
    const problem = copies.problem()
    if (problem) return refuse(problem)
    if (await act(() => action("/inbox/new?compose", { data: { ...mail, ...copies.addresses, hold: true } }))) forget()
  }
  const onKey = (e: KeyboardEvent) => {
    if (e.key !== "Enter" || !(e.metaKey || e.ctrlKey)) return
    e.preventDefault()
    void send()
  }
  const change = (part: Partial<typeof mail>) => setMail({ ...mail, ...part })
  const shown = ["to", "subject", "text"].some((name) => errors[name])
  return (
    <form ref={form} noValidate className="flex min-w-0 flex-1 flex-col bg-kumo-base" onSubmit={(e) => void send(e)} onKeyDown={onKey}>
      <header className="flex h-14 shrink-0 items-center justify-between gap-2 border-b border-kumo-hairline px-4">
        <h1 className="text-base font-semibold">{t("inbox.new")}</h1>
        <IconButton label={t("reply.hide")} icon={<XIcon />} onClick={() => void router.visit(back)} />
      </header>
      <div className="mx-auto flex min-h-0 w-full max-w-4xl flex-1 flex-col overflow-y-auto px-4 py-2 [&>*]:shrink-0">
        <Alert>{shown ? formError : error}</Alert>
        <Line label={t("compose.from")} field={mailboxes.length > 1 ? <Choice size="sm" label={t("compose.from")} value={mail.mailboxId} onChange={(mailboxId) => change({ mailboxId })} options={mailboxes.map((b) => ({ value: b.id, label: `${b.name} <${b.address}>` }))} /> : <span className="min-w-0 truncate">{`${mailboxes[0]!.name} <${mailboxes[0]!.address}>`}</span>} />
        <Line label={t("compose.to")} type="email" name="to" required error={errors["to"]} value={mail.to} onChange={(e) => change({ to: e.target.value })}>
          {!lines.cc && <Button variant="ghost" size="sm" aria-label={t("copies.addCc")} title={t("copies.addCc")} onClick={() => add("cc")}>{t("copies.cc")}</Button>}
          {!lines.bcc && <Button variant="ghost" size="sm" aria-label={t("copies.addBcc")} title={t("copies.addBcc")} onClick={() => add("bcc")}>{t("copies.bcc")}</Button>}
        </Line>
        {lines.cc && <Line label={t("copies.cc")} name="cc" placeholder={t("copies.placeholder")} value={cc} onChange={(e) => copies.setCc(e.target.value)} />}
        {lines.bcc && <Line label={t("copies.bcc")} name="bcc" placeholder={t("copies.placeholder")} value={bcc} onChange={(e) => copies.setBcc(e.target.value)} />}
        <Line label={t("compose.subject")} name="subject" required error={errors["subject"]} value={mail.subject} onChange={(e) => change({ subject: e.target.value })} />
        <textarea className="min-h-48 flex-1 shrink resize-none bg-transparent py-3 outline-none placeholder:text-kumo-placeholder" aria-label={t("compose.text")} placeholder={t("compose.placeholder")} aria-invalid={errors["text"] ? true : undefined} value={mail.text} onChange={(e) => change({ text: e.target.value })} />
        {errors["text"] && <p role="alert" className="pb-2 text-sm text-kumo-danger">{errors["text"]}</p>}
        {signature && <SignatureBlock text={signature.text} html={signature.html} signed={mail.signed} onChange={(signed) => change({ signed })} />}
        <footer className="flex items-center justify-between py-3">
          <Button type="submit" variant="primary" disabled={pending} title={tooltip({ label: t("compose.send"), key: "⌘/Ctrl+Enter" })}>{t("compose.send")}</Button>
          <IconButton
            label={t("compose.discard")}
            icon={<TrashIcon />}
            onClick={() => {
              forget()
              void router.visit(back)
            }}
          />
        </footer>
      </div>
    </form>
  )
}
