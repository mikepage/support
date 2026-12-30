// Above a conversation's mail: three buttons, and the one you choose opens
// here: an answer with files, a note, or a mail sent on (ForwardForm.tsx).
// What is typed is kept in this browser tab per conversation, so looking at
// another one loses nothing. Colleagues see that someone is writing.
import { Button, cn } from "@cloudflare/kumo"
import { ArrowBendUpLeftIcon, type Icon, MagicWandIcon, NoteIcon, PaperclipIcon, ShareFatIcon, UserPlusIcon, XIcon } from "@phosphor-icons/react"
import { action, useShared } from "@void/react"
import { type KeyboardEvent, type Ref, useEffect, useImperativeHandle, useRef, useState } from "react"
import { flushSync } from "react-dom"
import { plainAddress } from "../../lib/mail/threading.ts"
import type { Undone } from "../../lib/mail/undo.ts"
import { fillIn } from "../../lib/placeholders.ts"
import type { Props } from "../../pages/inbox/[id].server.ts"
import { useActions, useRefresh } from "../actions.ts"
import { tooltip } from "../commands.ts"
import { useCopies } from "../copies.ts"
import { useI18n } from "../i18n.ts"
import AssistantPanel from "./AssistantPanel.tsx"
import ForwardForm, { type ForwardHandle } from "./ForwardForm.tsx"
import { Alert, Choice, IconButton } from "./kit.tsx"
import { CopyFields, SignatureBlock } from "./mail-parts.tsx"
import MentionField from "./MentionField.tsx"
import type { Message } from "./MessageCard.tsx"

interface Upload {
  id: string
  filename: string
  size: number
}
type Mode = "reply" | "note" | "forward"
interface Draft {
  text: string
  mode: "reply" | "note"
  files: Upload[]
  to?: string
  cc?: string
  bcc?: string
  signed?: boolean
}
export interface ReplyHandle {
  focus: (as: "reply" | "note") => void
  /** `back`: one that was taken back, to go on with. */
  forward: (message?: Message, back?: Undone) => void
  /** A mail that was taken back, to go on with. */
  restore: (mail: Undone) => void
}
const mostBytes = 15 * 1024 * 1024
const joined = (text: string, more: string) => (text ? `${text.trimEnd()}\n\n${more}` : more)

interface Box {
  conversation: Props["conversation"]
  people: Props["people"]
  savedReplies: Props["savedReplies"]
  assistant: boolean
  /** What Forward sends on, unless another one is chosen. */
  lastMail: Message | undefined
  ref: Ref<ReplyHandle>
}
/** The page makes a new box per conversation. */
export default function ReplyBox({ conversation: c, people, savedReplies, assistant, lastMail, ref }: Box) {
  const { t } = useI18n()
  const { user } = useShared<{ user: { name: string } | null }>()
  const { act, refuse, clear, error, pending } = useActions()
  const refresh = useRefresh()
  const { id } = c

  const [mode, setMode] = useState<Mode>("reply")
  /** Closed it is only the buttons, so the mail has the room. */
  const [open, setOpen] = useState(false)
  const [assisting, setAssisting] = useState(false)
  /** Spam is not answered, but can be sent on. */
  const spam = c.status === "spam"
  const [text, setText] = useState("")
  const [signed, setSigned] = useState(true)
  const [files, setFiles] = useState<Upload[]>([])
  const [to, setTo] = useState(c.recipients[0] ?? "")

  // Whoever was on the last mail, until the writer changes it. They belong to
  // the contact's mail: an answer to someone else starts without them.
  const usualFor = (address: string) => (address === c.recipients[0] ? c.cc : [])
  const usual = usualFor(to)
  const copies = useCopies(usual)
  const { cc, bcc } = copies
  const filled = useRef(cc)
  const fillUsual = (list = usual) => {
    copies.fill(list)
    filled.current = list.join(", ")
  }
  const usualKey = usual.join(", ")
  useEffect(() => {
    if (filled.current !== usualKey && cc === filled.current && !bcc) fillUsual()
    // Only when they are others.
  }, [usualKey])

  const [uploading, setUploading] = useState(false)
  const blocked = mode === "reply" ? c.blocked.find((b) => [to, ...copies.addresses.cc, ...copies.addresses.bcc].includes(b.email)) : undefined
  const ready = Boolean(text.trim()) && !pending && !uploading

  const box = useRef<HTMLElement>(null)
  const forwardForm = useRef<ForwardHandle>(null)
  const shut = () => {
    flushSync(() => setOpen(false))
    box.current?.querySelector("button")?.focus()
  }
  const focus = (as: "reply" | "note") => {
    flushSync(() => {
      setMode(as)
      setOpen(true)
    })
    box.current?.querySelector<HTMLElement>("[data-writer] textarea")?.focus()
  }
  const forward = (message = lastMail, back?: Undone) => {
    if (!message) return
    flushSync(() => {
      setMode("forward")
      setOpen(true)
    })
    forwardForm.current?.start(message, back)
  }
  const restore = (mail: Undone) => {
    flushSync(() => {
      if (c.recipients.includes(mail.to)) setTo(mail.to)
      setText(text ? joined(mail.text, text) : mail.text)
      setSigned(mail.signed)
      setFiles([...mail.files, ...files])
    })
    // After the usual people for that address.
    copies.fill(mail.cc, mail.bcc)
    focus("reply")
  }
  useImperativeHandle(ref, () => ({ focus, forward, restore }))

  const submit = async (close = false) => {
    if (!ready || blocked || mode === "forward") return
    if (mode === "reply") {
      const problem = copies.problem()
      if (problem) {
        copies.setShown(true)
        return refuse(problem)
      }
    }
    const seen = c.messages.findLast((m) => m.direction !== "note")?.id
    const ok = await act(() =>
      mode === "note"
        ? action("/inbox/:id?note", { params: { id }, data: { text } })
        : action("/inbox/:id?reply", { params: { id }, data: { text, to, ...copies.addresses, close, hold: true, signed, files: files.map((x) => x.id), ...(seen ? { seen } : {}) } }),
    )
    // Shows the newer mail, when that was the reason.
    if (!ok) return void refresh()
    setText("")
    setFiles([])
    setSigned(true)
    fillUsual()
    shut()
  }

  const picker = useRef<HTMLInputElement>(null)
  const attach = async () => {
    setUploading(true)
    clear()
    let all = files
    for (const file of [...(picker.current?.files ?? [])]) {
      const total = all.reduce((sum, x) => sum + x.size, file.size)
      const res = total > mostBytes ? null : await fetch(`/api/uploads?name=${encodeURIComponent(file.name)}`, { method: "POST", headers: { "content-type": file.type || "application/octet-stream" }, body: file }).catch(() => null)
      if (res?.ok) setFiles((all = [...all, (await res.json()) as Upload]))
      else refuse(t("reply.uploadFailed", { name: file.name }))
    }
    setUploading(false)
    if (picker.current) picker.current.value = ""
  }
  const insert = (chosen: string) => {
    const saved = savedReplies.find((r) => r.id === chosen)
    if (saved) setText(joined(text, fillIn(saved.body, { customer: c.contact.name, me: user?.name })))
  }
  const onKey = (e: KeyboardEvent) => {
    if (e.key === "Enter" && (e.metaKey || e.ctrlKey)) {
      e.preventDefault()
      void submit(e.shiftKey && mode === "reply")
    } else if (e.key === "Escape") (e.target as HTMLElement).blur() // back to the shortcuts
  }

  // The draft, in this tab only.
  const draftKey = `draft:${id}`
  const read = useRef(false)
  useEffect(() => {
    const saved = sessionStorage.getItem(draftKey)
    if (!saved) return
    const draft = JSON.parse(saved) as Draft
    setMode(draft.mode)
    setText(draft.text)
    setFiles(draft.files)
    setSigned(draft.signed ?? true)
    if (draft.to && c.recipients.includes(draft.to)) setTo(draft.to)
    if (draft.cc !== undefined) copies.setCc(draft.cc)
    if (draft.bcc) copies.setBcc(draft.bcc)
    copies.setShown(Boolean(draft.cc || draft.bcc))
    setOpen(!spam)
    // Once, when the box is made.
  }, [])
  useEffect(() => {
    // Not before the kept one is read.
    if (!read.current) return void (read.current = true)
    if (text || files.length) sessionStorage.setItem(draftKey, JSON.stringify({ text, mode: mode === "note" ? "note" : "reply", files, to, cc, bcc, signed } satisfies Draft))
    else sessionStorage.removeItem(draftKey)
  }, [draftKey, text, mode, files, to, cc, bcc, signed])

  const others = useWriting(id, c.writing, mode === "reply" && Boolean(text.trim()), text)

  const modes: { id: Mode; label: string; icon: Icon; key: string; go: () => void }[] = [
    ...(spam
      ? []
      : [
          { id: "reply" as const, label: t("reply.reply"), icon: ArrowBendUpLeftIcon, key: "r", go: () => focus("reply") },
          { id: "note" as const, label: t("reply.note"), icon: NoteIcon, key: "n", go: () => focus("note") },
        ]),
    ...(lastMail ? [{ id: "forward" as const, label: t("forward.title"), icon: ShareFatIcon, key: "f", go: () => forward() }] : []),
  ]
  return (
    <section ref={box} aria-label={t("reply.box")} className={cn("flex flex-col gap-3 rounded-lg p-3 ring ring-kumo-line", open && mode === "note" ? "bg-kumo-warning-tint" : "bg-kumo-base")}>
      {spam && !open && <p className="text-kumo-subtle">{t("spam.here")}</p>}
      {others.length > 0 && <p role="status" className="text-sm text-kumo-subtle">{t(others.length > 1 ? "conversation.writingMore" : "conversation.writingOne", { names: others.join(", ") })}</p>}
      <div className="flex flex-wrap items-center gap-2">
        {modes.map((m) => <Button key={m.id} size="sm" variant={open && m.id === mode ? "primary" : "secondary"} {...(open ? { "aria-pressed": m.id === mode } : {})} title={tooltip(m)} icon={<m.icon />} onClick={m.go}>{m.label}</Button>)}
        {!open && text.trim() && !spam && <span className="min-w-0 flex-1 truncate text-sm text-kumo-subtle">{t("reply.draft", { text: text.trim().slice(0, 120) })}</span>}
        {open && (
          <>
            <span className="flex-1" />
            <IconButton label={t("reply.hide")} icon={<XIcon />} onClick={shut} />
          </>
        )}
      </div>
      {open && mode === "reply" && (
        <div className="flex min-w-0 items-center gap-2 text-sm">
          <span className="text-kumo-subtle">{t("reply.to")}</span>
          {c.recipients.length > 1 ? <Choice size="sm" label={t("reply.to")} value={to} onChange={setTo} options={c.recipients.map((r) => ({ value: r, label: plainAddress(r) }))} /> : <span className="truncate">{plainAddress(to)}</span>}
          {!copies.shown && <Button size="sm" variant="ghost" icon={<UserPlusIcon />} onClick={() => copies.setShown(true)}>{t("copies.add")}</Button>}
        </div>
      )}
      {lastMail && (
        <ForwardForm
          ref={forwardForm}
          hidden={!open || mode !== "forward"}
          conversation={c}
          onSent={shut}
          onResume={() => {
            setMode("forward")
            setOpen(true)
          }}
        />
      )}
      {open && mode !== "forward" && (
        <form
          className="flex flex-col gap-3"
          onSubmit={(e) => {
            e.preventDefault()
            void submit()
          }}
        >
          <Alert>{error}</Alert>
          {mode === "reply" && copies.shown && <CopyFields copies={copies} />}
          {blocked && (
            <p className="flex flex-wrap items-center gap-2 text-sm text-kumo-warning">
              {t(`blocked.${blocked.reason}`, { email: plainAddress(blocked.email) })}
              <Button size="sm" onClick={() => void act(() => action("/inbox/:id?unblock", { params: { id }, data: { email: blocked.email } }))}>{t("blocked.lift")}</Button>
            </p>
          )}
          {assisting && mode === "reply" && (
            <AssistantPanel
              conversation={c}
              text={text}
              onUse={(draft) => {
                setText(draft)
                setAssisting(false)
              }}
            />
          )}
          <div data-writer>
            <MentionField key={mode} people={mode === "note" ? people : null} rows={5} aria-label={t(mode === "note" ? "reply.note" : "reply.reply")} placeholder={t(mode === "note" ? "reply.notePlaceholder" : "reply.placeholder")} value={text} onChange={setText} onKeyDown={onKey} />
          </div>
          {mode === "reply" && files.length > 0 && (
            <ul className="flex flex-wrap gap-2">
              {files.map((file) => (
                <li key={file.id} className="flex max-w-full items-center gap-1 rounded-md py-0.5 pr-0.5 pl-2 text-sm ring ring-kumo-line">
                  <span className="truncate">{file.filename}</span>
                  <IconButton label={t("reply.removeFile", { name: file.filename })} icon={<XIcon />} onClick={() => setFiles(files.filter((x) => x.id !== file.id))} />
                </li>
              ))}
            </ul>
          )}
          {mode === "reply" && <SignatureBlock text={c.mailbox.signature} html={c.mailbox.signatureHtml} signed={signed} onChange={setSigned} />}
          <div className="flex flex-wrap items-center gap-2">
            {mode === "reply" && (
              <>
                <input ref={picker} type="file" multiple hidden onChange={() => void attach()} />
                <IconButton label={t("reply.attach")} icon={<PaperclipIcon />} disabled={uploading} onClick={() => picker.current?.click()} />
                {assistant && <IconButton label={t("assistant.title")} icon={<MagicWandIcon />} aria-expanded={assisting} onClick={() => setAssisting(!assisting)} />}
                {uploading && <span role="status" className="text-sm text-kumo-subtle">{t("reply.uploading")}</span>}
                {savedReplies.length > 0 && <Choice size="sm" className="max-w-44" label={t("reply.saved")} empty={t("reply.saved")} value="" onChange={insert} options={savedReplies.map((r) => ({ value: r.id, label: r.title }))} />}
              </>
            )}
            <span className="flex-1" />
            {mode === "note" ? (
              <Button type="submit" variant="primary" size="sm" disabled={!ready}>{t("reply.addNote")}</Button>
            ) : (
              <>
                <Button size="sm" disabled={!ready || Boolean(blocked)} onClick={() => void submit(true)}>{t("reply.sendClose")}</Button>
                <Button type="submit" variant="primary" size="sm" disabled={!ready || Boolean(blocked)}>{t("reply.send")}</Button>
              </>
            )}
          </div>
        </form>
      )}
    </section>
  )
}

/** Tells colleagues while there is an answer in the box, and hears who else is writing. */
const useWriting = (id: string, names: string[], writing: boolean, text: string) => {
  const [others, setOthers] = useState(names)
  const key = names.join("\n")
  useEffect(() => setOthers(key ? key.split("\n") : []), [key])
  const typedAt = useRef(0)
  useEffect(() => void (typedAt.current = Date.now()), [text])
  useEffect(() => {
    if (!writing) return
    const tell = async (now: boolean) => {
      const res = await fetch(`/api/writing/${id}`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ writing: now }), keepalive: true }).catch(() => null)
      if (res?.ok) setOthers(((await res.json()) as { names: string[] }).names)
    }
    void tell(true)
    // A draft left alone for two minutes no longer counts as writing.
    const timer = setInterval(() => {
      if (document.visibilityState === "visible" && Date.now() - typedAt.current < 120_000) void tell(true)
    }, 8000)
    return () => {
      clearInterval(timer)
      void tell(false)
    }
  }, [id, writing])
  return others
}
