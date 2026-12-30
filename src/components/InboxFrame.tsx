// The inbox: the list of conversations, and next to it the open one (the
// children). On a phone it is one or the other. The list looks for new mail
// every 20 seconds while the page is in view.
import { Badge, DropdownMenu, Input, LinkButton, cn } from "@cloudflare/kumo"
import { ArrowBendUpLeftIcon, AtIcon, CaretDownIcon, CheckIcon, GearIcon, HourglassMediumIcon, MagnifyingGlassIcon, NotePencilIcon, StackIcon, TrayIcon, UserIcon, XIcon } from "@phosphor-icons/react"
import { useRouter } from "@void/react"
import { type FormEvent, type ReactNode, useEffect, useRef, useState } from "react"
import type { Inbox } from "../../lib/inbox.ts"
import { useRefresh } from "../actions.ts"
import { tooltip, useCommands } from "../commands.ts"
import { useI18n } from "../i18n.ts"
import { overlayOpen, useShortcuts } from "../shortcuts.ts"
import BulkBar from "./BulkBar.tsx"
import Face from "./Face.tsx"
import { Choice, IconButton, Link } from "./kit.tsx"

const views = ["open", "unassigned", "mine", "snoozed", "closed", "all", "spam"] as const
type View = (typeof views)[number]
/** The three a day is about; the others are under "More". */
const moreViews: readonly View[] = views.slice(3)

interface Change {
  view?: View
  saved?: string | null
  mailbox?: string | null
  tag?: string | null
  company?: null
  cursor?: string | null
  q?: string | null
}
const queryOf = (inbox: Inbox, change: Change = {}) => {
  const params = new URLSearchParams()
  const next = { view: inbox.view as string, saved: inbox.saved, mailbox: inbox.mailbox, tag: inbox.tag, company: inbox.company?.id ?? null, q: inbox.q as string | null, cursor: null as string | null, ...change }
  for (const [name, value] of Object.entries(next)) if (value && !(name === "view" && value === "open")) params.set(name, value)
  const text = params.toString()
  return text ? `?${text}` : ""
}

export default function InboxFrame({ inbox, current, composing, children }: { inbox: Inbox; current?: string; composing?: boolean; children?: (back: string) => ReactNode }) {
  const { t, f } = useI18n()
  const router = useRouter()
  const refresh = useRefresh()
  const query = (change?: Change) => queryOf(inbox, change)
  const back = `/inbox${query({ cursor: inbox.cursor })}`
  const { write, manage } = inbox.can

  /** How long ago: minutes, then hours, then the day. */
  const when = (at: number) => {
    const minutes = Math.max(1, Math.floor((Date.now() - at) / 60_000))
    if (minutes >= 24 * 60) return f.date(at, { day: "numeric", month: "short" })
    const [count, unit] = minutes < 60 ? [minutes, "minute"] : [Math.floor(minutes / 60), "hour"]
    return f.number(count, { style: "unit", unit, unitDisplay: "narrow" })
  }

  // What the list is of, chosen on top of it: everything, a shared view
  // (pages/views.tsx) or one mailbox. One company's mail (pages/companies):
  // choosing anything in the menu leaves it.
  const everything = inbox.mailboxes.length > 1 ? t("inbox.allMailboxes") : (inbox.mailboxes[0]?.name ?? t("inbox.title"))
  const to = (change: Change): Change => ({ saved: null, mailbox: null, company: null, ...change })
  const lists = [
    { id: "all", label: everything, icon: TrayIcon, open: inbox.openInAll as number | null, active: !inbox.company && !inbox.saved && !inbox.mailbox, change: to({}) },
    ...inbox.savedViews.map((v) => ({ id: v.id, label: v.name || t("views.waiting", { hours: v.hours ?? 0 }), icon: v.hours ? HourglassMediumIcon : StackIcon, open: v.open as number | null, active: !inbox.company && v.id === inbox.saved, change: to({ saved: v.id }) })),
    ...(inbox.mailboxes.length > 1 ? inbox.mailboxes.map((b) => ({ id: b.id, label: b.name, icon: AtIcon, open: null, active: !inbox.company && b.id === inbox.mailbox, change: to({ mailbox: b.id }) })) : []),
  ]
  const chosen = inbox.company?.name ?? lists.find((x) => x.active)?.label ?? everything

  /** Ticked in the list. What the list no longer shows is no longer picked. */
  const [ticked, setPicked] = useState<string[]>([])
  const picked = ticked.filter((id) => inbox.conversations.some((c) => c.id === id))
  const togglePicked = (id: string) => setPicked(picked.includes(id) ? picked.filter((x) => x !== id) : [...picked, id])

  /** The first of the three is "open", or the one chosen from its menu. */
  const firstView = moreViews.includes(inbox.view) ? inbox.view : "open"
  /** Only the three are counted: the others can be the whole archive. */
  const numberOf = (view: View) => (inbox.counts as Record<string, number | undefined>)[view] ?? `${inbox.conversations.length}${inbox.nextCursor || inbox.cursor ? "+" : ""}`

  // The search takes the place of the list's name while it is open.
  const [searching, setSearching] = useState(Boolean(inbox.q || inbox.tag))
  const field = useRef<HTMLInputElement>(null)
  const asked = useRef(false)
  useEffect(() => {
    if (searching && asked.current) field.current?.focus()
    asked.current = false
  }, [searching])
  const search = () => {
    asked.current = true
    if (searching) field.current?.focus()
    setSearching(true)
  }
  const stopSearching = () => {
    setSearching(false)
    if (inbox.q || inbox.tag) void router.visit(`/inbox${query({ tag: null, q: null })}`)
  }
  const find = (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault()
    const q = field.current?.value.trim() || null
    void router.visit(`/inbox${query({ q })}`)
  }

  // Where the open conversation was in the list: once closed it leaves it, and "next" is what took its place.
  const list = useRef<HTMLUListElement>(null)
  const was = useRef(0)
  const place = inbox.conversations.findIndex((c) => c.id === current)
  useEffect(() => {
    if (place >= 0) was.current = place
    list.current?.querySelector('[aria-current="true"]')?.scrollIntoView({ block: "nearest" })
    // Not when new mail only moves it down.
  }, [current])
  const go = (by: 1 | -1) => {
    const next = !current ? 0 : place >= 0 ? place + by : by === 1 ? was.current : was.current - 1
    const chosen = inbox.conversations[next]
    if (chosen) void router.visit(`/inbox/${chosen.id}${query({ cursor: inbox.cursor })}`)
  }

  /** Next to the same list (pages/inbox/new.tsx), from the mailbox that is chosen here. */
  const composeAt = `/inbox/new${query({ cursor: inbox.cursor })}`
  const canCompose = write && inbox.mailboxes.length > 0
  useShortcuts((key) => {
    if (key === "j") return () => go(1)
    if (key === "k") return () => go(-1)
    if (key === "u" && current) return () => router.visit(back)
    if (key === "/") return search
    if (key === "x" && write && current && place >= 0) return () => togglePicked(current)
    return undefined
  })
  useCommands(
    [
      ...(canCompose ? [{ id: "compose", label: t("inbox.new"), icon: NotePencilIcon, key: "c", run: () => router.visit(composeAt) }] : []),
      ...lists.map((x) => ({ id: `list-${x.id}`, label: `${t("nav.inbox")}: ${x.label}`, icon: x.icon, run: () => router.visit(`/inbox${query(x.change)}`) })),
      ...views.map((view) => ({ id: `view-${view}`, label: `${t("nav.inbox")}: ${t(`view.${view}`)}`, icon: TrayIcon, run: () => router.visit(`/inbox${query({ view })}`) })),
    ],
    1,
  )
  useEffect(() => {
    const timer = setInterval(() => {
      if (document.visibilityState === "visible" && !overlayOpen()) void refresh()
    }, 20_000)
    return () => clearInterval(timer)
  }, [refresh])

  const beside = Boolean(current || composing)
  return (
    <div className="flex h-[calc(100dvh-3.5rem)] min-w-0 md:h-dvh">
      <section aria-label={t("inbox.list")} className={cn("min-h-0 w-full min-w-0 shrink-0 flex-col border-r border-kumo-hairline bg-kumo-base md:flex md:w-72 lg:w-88", beside ? "hidden" : "flex")}>
        <header className="flex h-14 shrink-0 items-center gap-1 border-b border-kumo-hairline px-3">
          {searching ? (
            <>
              <form role="search" action="/inbox" method="get" className="flex min-w-0 flex-1 items-center gap-2" onSubmit={find}>
                <Input key={inbox.q} ref={field} type="search" name="q" size="sm" className="min-w-0 flex-1" defaultValue={inbox.q} placeholder={t("inbox.search")} aria-label={t("inbox.search")} onKeyDown={(e) => e.key === "Escape" && stopSearching()} />
                {inbox.tags.length > 0 && <Choice size="sm" className="max-w-32" label={t("inbox.tag")} empty={t("inbox.allTags")} value={inbox.tag} onChange={(tag) => void router.visit(`/inbox${query({ tag: tag || null, q: field.current?.value.trim() || null })}`)} options={inbox.tags.map((tag) => ({ value: tag, label: tag }))} />}
                {/* Enter only sends a form with more than one field when it has a button. */}
                <button type="submit" hidden />
              </form>
              <IconButton label={t("inbox.stopSearch")} icon={<XIcon />} onClick={stopSearching} />
            </>
          ) : (
            <>
              <div className="min-w-0 flex-1">
                <DropdownMenu>
                  <DropdownMenu.Trigger
                    render={
                      <button type="button" title={t("views.choose")} className="flex max-w-full cursor-pointer items-center gap-1.5 rounded-md px-1.5 py-1 text-base font-semibold hover:bg-kumo-tint">
                        <span className="truncate">{chosen}</span>
                        <CaretDownIcon size={12} weight="bold" className="shrink-0 text-kumo-subtle" aria-hidden />
                      </button>
                    }
                  />
                  <DropdownMenu.Content align="start" className="max-h-[70dvh] min-w-56 overflow-y-auto">
                    {lists.map((x) => (
                      <DropdownMenu.Item key={x.id} icon={x.active ? CheckIcon : x.icon} onClick={() => void router.visit(`/inbox${query(x.change)}`)}>
                        <span className="min-w-0 flex-1 truncate">{x.label}</span>
                        {x.open !== null && <span className="pl-4 text-kumo-subtle tabular-nums">{x.open}</span>}
                      </DropdownMenu.Item>
                    ))}
                    {manage && (
                      <>
                        <DropdownMenu.Separator />
                        <DropdownMenu.Item icon={GearIcon} onClick={() => void router.visit("/views")}>{t("views.manage")}</DropdownMenu.Item>
                      </>
                    )}
                  </DropdownMenu.Content>
                </DropdownMenu>
              </div>
              <IconButton label={t("keys.search")} title={tooltip({ label: t("keys.search"), key: "/" })} icon={<MagnifyingGlassIcon />} onClick={search} />
              {canCompose && <LinkButton href={composeAt} variant="ghost" size="sm" shape="square" aria-label={t("inbox.new")} title={tooltip({ label: t("inbox.new"), key: "c" })} icon={<NotePencilIcon />} />}
            </>
          )}
        </header>
        {picked.length > 0 ? (
          <BulkBar inbox={inbox} picked={picked} onPick={setPicked} />
        ) : (
          <nav aria-label={t("view.label")} className="flex shrink-0 gap-1 border-b border-kumo-hairline px-3">
            {[firstView, ...views.slice(1, 3)].map((view) => {
              const active = view === inbox.view
              return (
                <div key={view} className={cn("-mb-px flex min-w-0 items-center border-b-2 border-transparent", active && "border-kumo-brand")}>
                  <Link href={`/inbox${query({ view })}`} aria-current={active ? "page" : undefined} className={cn("truncate px-1.5 py-2.5 text-sm text-kumo-subtle no-underline hover:text-kumo-default", active && "font-medium text-kumo-default")}>
                    <span className="tabular-nums">{numberOf(view)}</span> {t(`view.${view}`)}
                  </Link>
                  {view === firstView && (
                    <DropdownMenu>
                      <DropdownMenu.Trigger render={<button type="button" aria-label={t("view.more")} title={t("view.more")} className="grid size-6 cursor-pointer place-items-center rounded text-kumo-subtle hover:bg-kumo-tint"><CaretDownIcon size={11} weight="bold" /></button>} />
                      <DropdownMenu.Content align="start">
                        {(["open", ...moreViews] as const).map((other) => <DropdownMenu.Item key={other} selected={other === inbox.view} onClick={() => void router.visit(`/inbox${query({ view: other })}`)}>{t(`view.${other}`)}</DropdownMenu.Item>)}
                      </DropdownMenu.Content>
                    </DropdownMenu>
                  )}
                </div>
              )
            })}
          </nav>
        )}
        {!inbox.mailboxes.length ? (
          <Nothing title={t("inbox.noMailbox")} text={t("inbox.noMailboxText")}>{manage && <LinkButton href="/mailboxes" variant="primary" size="sm">{t("inbox.addMailbox")}</LinkButton>}</Nothing>
        ) : !inbox.conversations.length ? (
          <Nothing title={t("inbox.empty")} text={t("inbox.emptyText")} />
        ) : (
          <ul ref={list} className="min-h-0 flex-1 overflow-y-auto">
            {inbox.conversations.map((c) => {
              const active = c.id === current
              const ticks = picked.includes(c.id)
              return (
                <li key={c.id} className={cn("group relative border-b border-kumo-hairline", active ? "bg-kumo-tint" : "hover:bg-kumo-tint/60", ticks && "bg-kumo-tint")}>
                  <Link href={`/inbox/${c.id}${query({ cursor: inbox.cursor })}`} aria-current={active ? "true" : undefined} className="grid grid-cols-[minmax(0,1fr)_auto] gap-x-2 gap-y-0.5 py-3 pr-3 pl-13 text-sm text-kumo-default no-underline outline-offset-[-2px]">
                    <span className={cn("truncate", c.unread && "font-semibold")}>
                      {c.who}
                      {c.unread && <span className="sr-only"> ({t("inbox.unread")})</span>}
                      {c.assignee && <span className="font-normal text-kumo-subtle"> {t("inbox.assignedTo", { name: c.assignee.split(" ")[0]! })}</span>}
                    </span>
                    <time suppressHydrationWarning className="text-xs leading-5 text-kumo-subtle" dateTime={new Date(c.at).toISOString()} title={f.dateTime(c.at)}>{when(c.at)}</time>
                    <span className={cn("truncate", c.unread && "font-semibold")}>{c.subject}</span>
                    <span className="flex items-center justify-end">{c.unread && <span aria-hidden className="size-2 rounded-full bg-kumo-brand" />}</span>
                    <span className="truncate text-kumo-subtle">
                      {c.last === "note" && <span className="mr-1 font-medium text-kumo-warning">{t("message.note")}</span>}
                      {c.last === "out" && <span title={t("inbox.answered")}><ArrowBendUpLeftIcon className="mr-1 inline" size={13} aria-label={t("inbox.answered")} /></span>}
                      {c.preview}
                    </span>
                    <span className="flex justify-end" title={c.assignee ? `${t("conversation.assignee")}: ${c.assignee}` : undefined}>
                      {c.assignee ? <Face name={c.assignee} size="xs" /> : <span aria-hidden className="grid size-5 place-items-center rounded-full border border-dashed border-kumo-line text-kumo-subtle"><UserIcon size={11} /></span>}
                    </span>
                    {(c.tags.length > 0 || (inbox.mailboxes.length > 1 && !inbox.mailbox)) && (
                      <span className="col-span-2 flex flex-wrap items-center gap-1 pt-0.5">
                        {inbox.mailboxes.length > 1 && !inbox.mailbox && <span className="text-xs text-kumo-subtle">{c.mailbox}</span>}
                        {c.tags.map((tag) => <Badge key={tag} variant="secondary">{tag}</Badge>)}
                      </span>
                    )}
                  </Link>
                  {/* Who it is. Pointing at it, or picking one, makes it the checkbox. */}
                  {write ? (
                    <label className="absolute top-3 left-3 grid size-7 cursor-pointer place-items-center">
                      <span className={cn("col-start-1 row-start-1 group-hover:invisible group-has-[input:focus-visible]:invisible", picked.length > 0 && "invisible")}><Face name={c.who} email={c.email} /></span>
                      <input type="checkbox" className={cn("col-start-1 row-start-1 size-4 cursor-pointer accent-(--color-kumo-brand) opacity-0 group-hover:opacity-100 focus-visible:opacity-100", picked.length > 0 && "opacity-100")} aria-label={t("bulk.pick", { subject: c.subject })} checked={ticks} onChange={() => togglePicked(c.id)} />
                    </label>
                  ) : (
                    <span className="absolute top-3 left-3"><Face name={c.who} email={c.email} /></span>
                  )}
                </li>
              )
            })}
          </ul>
        )}
        {(inbox.cursor || inbox.nextCursor) && (
          <nav aria-label={t("inbox.older")} className="flex shrink-0 justify-between gap-2 border-t border-kumo-hairline p-2">
            {inbox.cursor ? <LinkButton size="sm" href={`/inbox${query()}`}>{t("inbox.newest")}</LinkButton> : <span />}
            {inbox.nextCursor && <LinkButton size="sm" rel="next" href={`/inbox${query({ cursor: inbox.nextCursor })}`}>{t("inbox.older")}</LinkButton>}
          </nav>
        )}
      </section>
      {beside ? children?.(back) : (
        <div className="hidden flex-1 place-items-center md:grid" aria-hidden>
          <TrayIcon size={48} weight="thin" className="text-kumo-placeholder" />
        </div>
      )}
    </div>
  )
}

const Nothing = ({ title, text, children }: { title: string; text: string; children?: ReactNode }) => (
  <div className="flex flex-col items-center gap-2 px-6 py-14 text-center">
    <p className="font-semibold">{title}</p>
    <p className="text-kumo-subtle">{text}</p>
    {children}
  </div>
)
