// A conversation: its mail in the middle, with the box to answer on top, and
// the side panel (ConversationDetails.tsx). Opening it marks it read.
import { DropdownMenu, LinkButton } from "@cloudflare/kumo"
import { ArrowBendUpLeftIcon, ArrowCounterClockwiseIcon, ArrowLeftIcon, CheckIcon, ClockIcon, EnvelopeIcon, GitMergeIcon, InfoIcon, NoteIcon, ProhibitIcon, ShareFatIcon, TagIcon, TrashIcon, UserIcon, WarningIcon } from "@phosphor-icons/react"
import { action, useRouter } from "@void/react"
import { useEffect, useRef, useState } from "react"
import { flushSync } from "react-dom"
import { plainAddress } from "../../lib/mail/threading.ts"
import type { Undone } from "../../lib/mail/undo.ts"
import { inLine, useActions, useRefresh } from "../../src/actions.ts"
import { type Command, tooltip, useCommands } from "../../src/commands.ts"
import ConversationDetails from "../../src/components/ConversationDetails.tsx"
import EraseDialog from "../../src/components/EraseDialog.tsx"
import Face from "../../src/components/Face.tsx"
import InboxFrame from "../../src/components/InboxFrame.tsx"
import { Alert, Choice, IconButton, Modal } from "../../src/components/kit.tsx"
import MergeDialog from "../../src/components/MergeDialog.tsx"
import MessageCard, { type Message } from "../../src/components/MessageCard.tsx"
import ReplyBox, { type ReplyHandle } from "../../src/components/ReplyBox.tsx"
import { type Draft, draftKey } from "../../src/compose.ts"
import { useI18n } from "../../src/i18n.ts"
import { useShortcuts } from "../../src/shortcuts.ts"
import { snoozes } from "../../src/snooze.ts"
import type { Props } from "./[id].server.ts"

export default function ConversationPage(props: Props) {
  const { id } = props.conversation
  return <InboxFrame inbox={props.inbox} current={id}>{(back) => <Conversation key={id} {...props} back={back} />}</InboxFrame>
}

const settled = ["sent", "sending", "queued"]

const Conversation = ({ inbox, conversation: c, people, me, savedReplies, assistant, canErase, back }: Props & { back: string }) => {
  const { t, f } = useI18n()
  const router = useRouter()
  const refresh = useRefresh()
  const { act, error, pending } = useActions()
  const can = inbox.can.write
  const params = { id: c.id }

  // "Mark unread" is meant for later: don't undo it by looking at the same page.
  const keepUnread = useRef(false)
  const setUnread = (unread: boolean) => action("/inbox/:id?unread", { params, data: { unread } })
  const block = (blocked: boolean) => void act(() => action("/inbox/:id?block", { params, data: { blocked } }))
  const assign = (assigneeId: string | null) => void act(() => action("/inbox/:id?assign", { params, data: { assigneeId } }))
  const setStatus = (status: "open" | "closed" | "snoozed" | "spam", until?: number) => void act(() => action("/inbox/:id?status", { params, data: { status, until: until ?? null } }))
  const assignee = people.find((p) => p.id === c.assigneeId)

  // Open: the last mail from the customer and all after it, and what went wrong. The rest is one click away.
  const [toggled, setToggled] = useState<string[]>([])
  const lastIn = c.messages.findLastIndex((m) => m.direction === "in")
  const isOpen = (m: Message, i: number) => (i >= lastIn || (m.status !== null && !settled.includes(m.status))) !== toggled.includes(m.id)
  const toggle = (id: string) => setToggled(toggled.includes(id) ? toggled.filter((x) => x !== id) : [...toggled, id])

  /** The newest is on top, under the box to answer. */
  const thread = useRef<HTMLDivElement>(null)
  const { length } = c.messages
  useEffect(() => {
    thread.current?.scrollTo({ top: 0 })
    // Left for another conversation meanwhile: no matter.
    if (c.unread && can && !keepUnread.current) void inLine(() => setUnread(false))
    // New mail in it is looked at too.
  }, [length])

  // A mail that waits a few seconds, and may be taken back.
  const reply = useRef<ReplyHandle>(null)
  const undone = (mail: Undone) => {
    if (mail.kind === "compose") {
      sessionStorage.setItem(draftKey, JSON.stringify(mail satisfies Draft))
      return void router.visit("/inbox/new")
    }
    if (mail.kind === "reply") reply.current?.restore(mail)
    else {
      const original = c.messages.find((m) => m.id === mail.forwardOf)
      if (original) reply.current?.forward(original, mail)
    }
    void refresh()
  }
  // Once it should be out: look how that went.
  useEffect(() => {
    const waiting = c.messages.filter((m) => m.status === "queued" || (m.status === "sending" && Date.now() - m.at < 60_000))
    if (!waiting.length) return
    const look = setTimeout(() => void refresh(), Math.max(0, ...waiting.map((m) => m.sendsIn ?? 0)) + 1500)
    return () => clearTimeout(look)
  }, [c.messages, refresh])

  const [dialog, setDialog] = useState<"details" | "erase" | "merge" | null>(null)
  const [snoozing, setSnoozing] = useState(false)
  const close = () => setDialog(null)
  /** The last mail: what Forward on top sends on. Each mail has its own button too. */
  const lastMail = c.messages.findLast((m) => m.direction !== "note" && m.status !== "queued" && !m.forwardOf)
  const page = useRef<HTMLElement>(null)
  const aside = useRef<HTMLElement>(null)
  const openAssign = () => page.current?.querySelector<HTMLElement>('[data-field="assign"] button')?.click()
  /** Labels are in the side panel, which is in a dialog where there's no room for it. */
  const toTag = () => {
    if (!aside.current?.offsetParent) flushSync(() => setDialog("details"))
    // The dialog takes the focus first.
    setTimeout(() => [...document.querySelectorAll<HTMLElement>('[data-field="tag"] input')].find((el) => el.offsetParent)?.focus(), 80)
  }

  // On top: what happens to nearly every conversation. In the side panel: the rest.
  const spam = c.status === "spam"
  const topActions: Command[] = [
    c.status === "open"
      ? { id: "close", label: t("conversation.close"), icon: CheckIcon, key: "e", run: () => setStatus("closed") }
      : { id: "reopen", label: t(spam ? "spam.not" : "conversation.reopen"), icon: ArrowCounterClockwiseIcon, key: "e", run: () => setStatus("open") },
    {
      id: "unread",
      label: t("conversation.unread"),
      icon: EnvelopeIcon,
      key: "U",
      run: () => {
        keepUnread.current = true
        void act(() => setUnread(true))
      },
    },
    ...(lastMail ? [{ id: "forward", label: t("forward.title"), icon: ShareFatIcon, key: "f", run: () => reply.current?.forward(lastMail) }] : []),
  ]
  const sideActions: Command[] = [
    ...(c.mergeable.length ? [{ id: "merge", label: t("merge.open"), icon: GitMergeIcon, key: "M", dialog: true, run: () => setDialog("merge") }] : []),
    ...(spam ? [] : [{ id: "spam", label: t("spam.mark"), icon: WarningIcon, key: "!", run: () => setStatus("spam") }]),
    ...(c.contact.spam ? [] : [{ id: "block", label: t("spam.block"), icon: ProhibitIcon, key: "B", run: () => block(true) }]),
    ...(canErase ? [{ id: "erase", label: t("erase.open"), icon: TrashIcon, key: "#", dialog: true, run: () => setDialog("erase") }] : []),
  ]
  const mine = c.assigneeId === me
  useCommands(
    can
      ? [
          ...(spam
            ? []
            : [
                { id: "reply", label: t("keys.reply"), icon: ArrowBendUpLeftIcon, key: "r", run: () => reply.current?.focus("reply") },
                { id: "note", label: t("keys.note"), icon: NoteIcon, key: "n", run: () => reply.current?.focus("note") },
              ]),
          ...topActions,
          ...(spam ? [] : snoozes.map((s) => ({ id: s.key, label: `${t("conversation.snooze")}: ${t(s.key)}`, icon: ClockIcon, run: () => setStatus("snoozed", s.until()) }))),
          { id: "mine", label: t(mine ? "conversation.unassignMe" : "conversation.assignMe"), icon: UserIcon, key: "m", run: () => assign(mine ? null : me) },
          ...people.filter((p) => p.id !== me && p.id !== c.assigneeId).map((p) => ({ id: `assign-${p.id}`, label: t("conversation.assignTo", { name: p.name }), icon: UserIcon, run: () => assign(p.id) })),
          { id: "tag", label: t("conversation.addTag"), icon: TagIcon, key: "l", run: toTag },
          ...sideActions,
        ]
      : [],
  )
  // Keys that open a choice; the palette has each choice by itself.
  useShortcuts((key) => (!can ? undefined : key === "a" ? openAssign : key === "s" && !spam ? () => setSnoozing(true) : undefined))

  const details = (
    <ConversationDetails
      conversation={c}
      actions={sideActions}
      tags={inbox.tags}
      can={can}
      pending={pending}
      onTag={(tag) => void act(() => action("/inbox/:id?tag", { params, data: { tag } }))}
      onUntag={(tag) => void act(() => action("/inbox/:id?untag", { params, data: { tag } }))}
      onAllow={() => block(false)}
    />
  )
  return (
    <>
      <section ref={page} className="flex min-w-0 flex-1 flex-col">
        <header className="flex min-h-14 shrink-0 items-center gap-2 border-b border-kumo-hairline bg-kumo-base px-3 py-2">
          <LinkButton href={back} variant="ghost" size="sm" shape="square" className="md:hidden" aria-label={t("inbox.back")} icon={<ArrowLeftIcon />} />
          <div className="min-w-0 flex-1">
            <h1 className="truncate text-base font-semibold" title={c.subject}>{c.subject}</h1>
            <p className="truncate text-xs text-kumo-subtle">
              {t("conversation.from", { who: c.contact.name ?? plainAddress(c.contact.email), mailbox: c.mailbox.address })}
              {c.status === "snoozed" && c.snoozedUntil && ` · ${t("conversation.snoozedUntil", { when: f.dateTime(c.snoozedUntil) })}`}
            </p>
          </div>
          {can && (
            <div role="group" aria-label={t("conversation.actions")} className="flex shrink-0 items-center">
              {topActions.map((a, i) => (
                <span key={a.id} className="flex">
                  <IconButton label={a.label} title={tooltip(a)} icon={a.icon ? <a.icon /> : null} disabled={pending} onClick={() => void a.run()} />
                  {i === 0 && !spam && (
                    <DropdownMenu open={snoozing} onOpenChange={setSnoozing}>
                      <DropdownMenu.Trigger render={<IconButton label={t("conversation.snooze")} title={tooltip({ label: t("conversation.snooze"), key: "s" })} icon={<ClockIcon />} disabled={pending} />} />
                      <DropdownMenu.Content>
                        {snoozes.map((s) => <DropdownMenu.Item key={s.key} onClick={() => setStatus("snoozed", s.until())}>{t(s.key)}</DropdownMenu.Item>)}
                      </DropdownMenu.Content>
                    </DropdownMenu>
                  )}
                </span>
              ))}
            </div>
          )}
          <IconButton className="xl:hidden" label={t("conversation.details")} icon={<InfoIcon />} aria-haspopup="dialog" onClick={() => setDialog("details")} />
        </header>
        <div ref={thread} className="flex min-h-0 flex-1 flex-col gap-3 overflow-y-auto p-3 md:p-5 [&>*]:shrink-0">
          <Alert>{error}</Alert>
          <div data-field="assign" className="flex flex-wrap items-center gap-2 text-sm">
            {assignee && <Face name={assignee.name} />}
            <span className="text-kumo-subtle">{t("conversation.assignee")}</span>
            {can ? (
              <>
                <Choice size="sm" label={t("conversation.assignee")} empty={t("conversation.nobody")} value={c.assigneeId} disabled={pending} onChange={(id) => assign(id || null)} options={people.map((p) => ({ value: p.id, label: p.name }))} />
                {!mine && <IconButton variant="secondary" label={t("conversation.assignMe")} title={tooltip({ label: t("conversation.assignMe"), key: "m" })} icon={<UserIcon />} disabled={pending} onClick={() => assign(me)} />}
              </>
            ) : (
              <span>{assignee?.name ?? t("conversation.nobody")}</span>
            )}
          </div>
          {can ? <ReplyBox ref={reply} conversation={c} people={people} savedReplies={savedReplies} assistant={assistant} lastMail={lastMail} /> : spam && <p className="text-kumo-subtle">{t("spam.here")}</p>}
          {c.messages
            .map((m, i) => (
              <MessageCard
                key={m.id}
                message={m}
                people={people}
                original={c.messages.find((x) => x.id === m.forwardOf)}
                open={isOpen(m, i)}
                canForward={can}
                canRetry={can && !pending}
                onToggle={() => toggle(m.id)}
                onForward={() => reply.current?.forward(m)}
                onRetry={() => void act(() => action("/inbox/:id?retry", { params, data: { id: m.id } }))}
                onUndone={undone}
              />
            ))
            .reverse()}
        </div>
      </section>
      <aside ref={aside} aria-label={t("conversation.details")} className="hidden w-72 shrink-0 overflow-y-auto border-l border-kumo-hairline bg-kumo-base p-4 xl:block">{details}</aside>
      <Modal open={dialog === "details"} onClose={close} title={t("conversation.details")}>{details}</Modal>
      {dialog === "erase" && <EraseDialog address={c.contact.email} onClose={close} onErased={() => void router.visit("/inbox")} />}
      {dialog === "merge" && <MergeDialog conversation={c} onClose={close} />}
    </>
  )
}
