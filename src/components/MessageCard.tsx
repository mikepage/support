// One message of a conversation, as a letter. Older ones are folded to a line.
import { Badge, Button, cn } from "@cloudflare/kumo"
import { PaperclipIcon, ShareFatIcon, WarningIcon } from "@phosphor-icons/react"
import { plainAddress } from "../../lib/mail/threading.ts"
import type { Undone } from "../../lib/mail/undo.ts"
import { mentionParts } from "../../lib/mentions.ts"
import type { Props } from "../../pages/inbox/[id].server.ts"
import { type MessageKey, useI18n } from "../i18n.ts"
import Face from "./Face.tsx"
import { IconButton } from "./kit.tsx"
import MailBody from "./MailBody.tsx"
import UndoSend from "./UndoSend.tsx"

export type Message = Props["conversation"]["messages"][number]
const list = (addresses: string[]) => addresses.map(plainAddress).join(", ")

interface Card {
  message: Message
  /** Of a forwarded one. */
  original: Message | undefined
  people: Props["people"]
  open: boolean
  canRetry: boolean
  canForward: boolean
  onToggle: () => void
  onRetry: () => void
  onForward: () => void
  onUndone: (mail: Undone) => void
}
export default function MessageCard({ message: m, original, people, open, canRetry, canForward, onToggle, onRetry, onForward, onUndone }: Card) {
  const { t, f } = useI18n()
  const size = (bytes: number) => (bytes < 1024 * 1024 ? `${Math.max(1, Math.round(bytes / 1024))} KB` : `${f.number(bytes / 1024 / 1024, { maximumFractionDigits: 1 })} MB`)
  const note = m.direction === "note"
  return (
    <article className={cn("flex gap-3 rounded-lg p-3 ring ring-kumo-line sm:p-4", note ? "bg-kumo-warning-tint" : "bg-kumo-base")}>
      <Face name={m.author ?? "?"} email={m.direction === "in" ? plainAddress(m.email ?? "") : null} className="self-start" />
      <div className="flex min-w-0 flex-1 flex-col gap-3">
        <div className="flex items-start gap-2">
          <button type="button" aria-expanded={open} title={t(open ? "message.fold" : "message.open")} onClick={onToggle} className="flex min-h-7 min-w-0 flex-1 cursor-pointer flex-wrap items-center gap-x-2 text-left">
            <span className={cn("min-w-0 wrap-anywhere", open && "grow")}>
              <strong className="font-semibold">{m.author ?? "?"}</strong>
              {m.direction !== "in" && !m.byRule && ` (${t(m.mine ? "message.me" : "message.team")})`}
              {note && <> <Badge variant="secondary">{t("message.note")}</Badge></>}
              {m.forwardOf && <> <Badge variant="secondary">{t("message.forwarded")}</Badge></>}
              {m.byRule && <> <Badge variant="secondary">{t("message.byRule")}</Badge></>}
              {open && m.direction === "out" && <span className="text-kumo-subtle"> {t("message.to", { email: plainAddress(m.email ?? "") })}</span>}
              {open && m.direction === "in" && m.email !== m.author && <span className="text-kumo-subtle"> {plainAddress(m.email ?? "")}</span>}
            </span>
            {!open && <span className="min-w-0 flex-1 basis-24 truncate text-kumo-subtle">{m.text.slice(0, 200)}</span>}
            {!open && m.files.length > 0 && <PaperclipIcon className="text-kumo-subtle" aria-hidden />}
            <time className="text-xs text-kumo-subtle" dateTime={new Date(m.at).toISOString()}>{f.dateTime(m.at)}</time>
          </button>
          {open && canForward && !note && m.status !== "queued" && !m.forwardOf && <IconButton label={t("forward.this")} icon={<ShareFatIcon />} onClick={onForward} />}
        </div>
        {open && (
          <>
            {m.cc.length > 0 && <p className="-mt-2 text-sm text-kumo-subtle">{t(m.direction === "in" ? "message.also" : "message.cc", { list: list(m.cc) })}</p>}
            {m.bcc.length > 0 && <p className="-mt-2 text-sm text-kumo-subtle">{t("message.bcc", { list: list(m.bcc) })}</p>}
            {m.replyTo && plainAddress(m.replyTo) !== m.email && <p className="text-sm text-kumo-subtle">{t("message.answersTo", { email: plainAddress(m.replyTo) })}</p>}
            {m.suspicious && <p className="flex items-start gap-1.5 text-sm text-kumo-warning"><WarningIcon className="mt-0.5 shrink-0" aria-hidden /> {t(m.chat ? "message.chat" : "message.suspicious")}</p>}
            {m.forwardOf && <p className="text-sm text-kumo-subtle">{t("message.forwardedMail", { author: original?.author ?? "?", when: original ? f.dateTime(original.at) : "" })}</p>}
            {note ? (
              <div className="whitespace-pre-wrap wrap-anywhere">{mentionParts(m.text, people).map((part, i) => (part.people.length ? <strong key={i} className="font-semibold text-kumo-link">{part.text}</strong> : part.text))}</div>
            ) : (
              (m.text || m.html) && <MailBody html={m.direction === "in" ? m.html : null} text={m.text} files={m.files} />
            )}
            {m.files.length > 0 && (
              <ul className="flex flex-wrap gap-2">
                {m.files.map((file) => (
                  <li key={file.id} className="flex max-w-full items-center gap-1.5 rounded-md px-2 py-1 text-sm ring ring-kumo-line">
                    <PaperclipIcon className="shrink-0 text-kumo-subtle" aria-hidden />
                    <a href={`/api/attachments/${file.id}`} target="_blank" rel="noopener" className="truncate text-kumo-link">{file.filename}</a>
                    <span className="shrink-0 text-kumo-subtle">{size(file.size)}</span>
                  </li>
                ))}
              </ul>
            )}
            {m.status === "queued" ? (
              <UndoSend message={m} onUndone={onUndone} />
            ) : (
              m.status &&
              m.status !== "sent" && (
                <p className="flex flex-wrap items-center gap-2 text-sm">
                  <Badge variant={m.status === "sending" ? "secondary" : "error"}>{t(`message.${m.status}` as MessageKey)}</Badge>
                  {m.error && <span className="text-kumo-subtle">{m.error}</span>}
                  {m.status === "failed" && canRetry && <Button size="sm" onClick={onRetry}>{t("message.retry")}</Button>}
                </p>
              )
            )}
          </>
        )}
      </div>
    </article>
  )
}
