// The signed-in frame: the sidebar with the app's name, the navigation and the
// user's corner, and the page next to it. The sidebar folds to its icons, and
// is a sheet behind a menu button on a narrow screen. A cookie remembers
// whether it is folded, so the server renders it right the first time.
import { Button, LinkProvider, Sidebar, cn, useSidebar } from "@cloudflare/kumo"
import { ListIcon, SidebarSimpleIcon } from "@phosphor-icons/react"
import { useShared } from "@void/react"
import { type ReactNode, useEffect } from "react"
import { useI18n } from "../i18n.ts"
import { AppLink, Link } from "./kit.tsx"
import UserMenu from "./UserMenu.tsx"

export interface ShellShared {
  user: { name: string; email: string } | null
  role: string | null
  path: string
  navOpen: boolean
}

const Brand = ({ name, home }: { name: string; home: string }) => (
  <Link href={home} className="flex min-w-0 items-center gap-2.5 text-kumo-default no-underline">
    <img src="/favicon.svg" alt="" width={28} height={28} className="shrink-0" />
    <span className="truncate text-lg font-semibold group-data-[state=collapsed]/sidebar:hidden">{name}</span>
  </Link>
)

const Menu = ({ name, home, extra, userItems, children }: { name: string; home: string; extra?: ReactNode; userItems?: ReactNode; children: ReactNode }) => {
  const { t } = useI18n()
  const { path } = useShared<ShellShared>()
  const { open, toggleSidebar, isMobile, setOpenMobile } = useSidebar()
  // Going to another page closes the sheet.
  useEffect(() => setOpenMobile(false), [path, setOpenMobile])
  const toggle = t(open ? "shell.collapse" : "shell.expand")
  return (
    <Sidebar {...(isMobile ? {} : { className: "sticky top-0 h-dvh" })}>
      <Sidebar.Header>
        <Brand name={name} home={home} />
      </Sidebar.Header>
      <Sidebar.Content role="navigation" aria-label={t("shell.navigation")}>{children}</Sidebar.Content>
      <Sidebar.Footer className="h-auto py-2">
        <div className="flex w-full min-w-0 items-center gap-1 group-data-[state=collapsed]/sidebar:flex-col">
          <div className="min-w-0 flex-1"><UserMenu>{userItems}</UserMenu></div>
          {extra}
          {!isMobile && <Button variant="ghost" shape="square" icon={<SidebarSimpleIcon />} aria-label={toggle} title={toggle} aria-expanded={open} onClick={toggleSidebar} />}
        </div>
      </Sidebar.Footer>
    </Sidebar>
  )
}

const TopBar = ({ name, home, extra }: { name: string; home: string; extra?: ReactNode }) => {
  const { t } = useI18n()
  const { setOpenMobile } = useSidebar()
  return (
    <header className="sticky top-0 z-20 flex h-14 items-center gap-2 border-b border-kumo-hairline bg-kumo-base px-3 md:hidden">
      <Button variant="ghost" shape="square" icon={<ListIcon />} aria-label={t("shell.menu")} onClick={() => setOpenMobile(true)} />
      <Brand name={name} home={home} />
      <span className="flex-1" />
      {extra}
    </header>
  )
}

/** `nav` is the sidebar's content (Sidebar.Group), `extra` sits beside the user's corner and in the top bar, `userItems` are in the user's menu. `flush`: the page fills the frame to its edges. */
export default function Shell({ name, home, nav, extra, userItems, flush, children }: { name: string; home: string; nav: ReactNode; extra?: ReactNode; userItems?: ReactNode; flush?: boolean; children: ReactNode }) {
  const shared = useShared<ShellShared>()
  const { locale } = useI18n()
  // The server sets <html lang> per request; after the user menu changes the
  // language, the shared data follows without a page load, so does lang.
  useEffect(() => void (document.documentElement.lang = locale), [locale])
  if (!shared.user) return <LinkProvider component={AppLink}><main className="grid min-h-dvh place-items-center p-4">{children}</main></LinkProvider>
  return (
    <LinkProvider component={AppLink}>
      <Sidebar.Provider defaultOpen={shared.navOpen} onOpenChange={(open) => void (document.cookie = `nav=${open ? "open" : "closed"}; Path=/; Max-Age=31536000; SameSite=Lax`)} defaultWidth={240} className="min-h-dvh">
        <Menu name={name} home={home} extra={extra} userItems={userItems}>{nav}</Menu>
        <div className="flex min-w-0 flex-1 flex-col">
          <TopBar name={name} home={home} extra={extra} />
          <main className={cn("flex min-w-0 flex-1 flex-col", !flush && "px-4 py-6 md:px-8 md:py-8")}>{children}</main>
        </div>
      </Sidebar.Provider>
    </LinkProvider>
  )
}
