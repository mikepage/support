// The sidebar's groups and items. Add a page here when you add one to pages/.
import { ArrowBendUpLeftIcon, AtIcon, BuildingsIcon, ChartBarIcon, DownloadSimpleIcon, GearIcon, type Icon, LightningIcon, StackIcon, TrayIcon } from "@phosphor-icons/react"
import type { MessageKey } from "./messages.ts"

export interface NavItem {
  href: string
  key: MessageKey
  icon: Icon
  /** Only for owners and admins. */
  manage?: boolean
}

export interface NavGroup {
  /** The group's heading; null for the top group, which has none. */
  key: MessageKey | null
  items: NavItem[]
}

export const nav: NavGroup[] = [
  {
    key: null,
    items: [
      { href: "/inbox", key: "nav.inbox", icon: TrayIcon },
      { href: "/companies", key: "companies.title", icon: BuildingsIcon },
      { href: "/reports", key: "nav.reports", icon: ChartBarIcon },
    ],
  },
  {
    key: "nav.answering",
    items: [
      { href: "/replies", key: "nav.replies", icon: ArrowBendUpLeftIcon },
      { href: "/rules", key: "nav.rules", icon: LightningIcon },
      { href: "/views", key: "views.title", icon: StackIcon },
    ],
  },
  {
    key: "nav.manage",
    items: [
      { href: "/mailboxes", key: "nav.mailboxes", icon: AtIcon },
      { href: "/import", key: "nav.import", icon: DownloadSimpleIcon, manage: true },
      { href: "/settings", key: "nav.settings", icon: GearIcon },
    ],
  },
]

/** The nav item a path is under: "/inbox/…" is under Inbox. */
export const navItemOf = (path: string) => nav.flatMap((g) => g.items).find((n) => path === n.href || path.startsWith(`${n.href}/`))
