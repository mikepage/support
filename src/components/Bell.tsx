// The bell in the user's corner: what the reader should look at (src/bell.ts).
import { Button, DropdownMenu } from "@cloudflare/kumo"
import { BellIcon } from "@phosphor-icons/react"
import { useRouter } from "@void/react"
import { askBell, type BellState, useBell } from "../bell.ts"
import { type MessageKey, useI18n } from "../i18n.ts"

export default function Bell() {
  const { t, f } = useI18n()
  const router = useRouter()
  const { unread, mail, items } = useBell()
  const say = (n: BellState["items"][number]) => t(`bell.${n.kind}` as MessageKey, { who: n.who ?? t("bell.rule") })
  return (
    <DropdownMenu>
      <DropdownMenu.Trigger
        render={
          <Button variant="ghost" shape="square" title={t("bell.title")} className="relative">
            <BellIcon size={16} aria-hidden />
            <span className="sr-only">{t("bell.title")}</span>
            {unread > 0 && (
              <span className="absolute -top-0.5 -right-0.5 grid h-4 min-w-4 place-items-center rounded-full bg-kumo-danger px-1 text-[10px] font-semibold text-white">
                <span className="sr-only">, {t("bell.unread")}: </span>
                {unread > 99 ? "99+" : unread}
              </span>
            )}
          </Button>
        }
      />
      <DropdownMenu.Content className="max-h-[70dvh] w-80 max-w-[calc(100vw-1.5rem)] overflow-y-auto">
        {!items.length && <p className="px-3 py-4 text-center text-kumo-subtle">{t("bell.empty")}</p>}
        {items.map((n) => (
          <DropdownMenu.Item key={n.id} className="h-auto items-start py-2" onClick={() => void router.visit(n.href)}>
            <span className="flex min-w-0 flex-1 flex-col">
              <span className={n.unread ? "font-semibold" : undefined}>
                {say(n)}
                {n.unread && <span className="sr-only"> ({t("bell.unread")})</span>}
              </span>
              <span className="truncate text-sm text-kumo-subtle">{n.subject}</span>
              <time className="text-xs text-kumo-subtle" dateTime={new Date(n.at).toISOString()}>{f.dateTime(n.at)}</time>
            </span>
            {n.unread && <span aria-hidden className="mt-1.5 size-2 shrink-0 rounded-full bg-kumo-brand" />}
          </DropdownMenu.Item>
        ))}
        <DropdownMenu.Separator />
        {unread > 0 && <DropdownMenu.Item closeOnClick={false} onClick={() => void askBell({ read: true })}>{t("bell.readAll")}</DropdownMenu.Item>}
        <DropdownMenu.CheckboxItem checked={mail} onCheckedChange={(on) => void askBell({ mail: on })}>{t("bell.mail")}</DropdownMenu.CheckboxItem>
      </DropdownMenu.Content>
    </DropdownMenu>
  )
}
