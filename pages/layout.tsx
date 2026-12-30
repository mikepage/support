// The signed-in frame around every page (src/components/Shell.tsx), with this
// app's navigation, the bell, the command palette and the list of shortcuts.
import "../src/app.css"
import { DropdownMenu, Sidebar } from "@cloudflare/kumo"
import { KeyboardIcon, MagnifyingGlassIcon, MoonIcon, SunIcon } from "@phosphor-icons/react"
import { useRouter, useShared } from "@void/react"
import { type ReactNode, useState } from "react"
import { useBellWatch } from "../src/bell.ts"
import { useCommands } from "../src/commands.ts"
import Bell from "../src/components/Bell.tsx"
import CommandPalette from "../src/components/CommandPalette.tsx"
import Shell from "../src/components/Shell.tsx"
import ShortcutsDialog from "../src/components/ShortcutsDialog.tsx"
import { useI18n } from "../src/i18n.ts"
import { nav, navItemOf } from "../src/nav.ts"
import { setTheme } from "../src/theme.ts"

interface Shared {
  user: { name: string; email: string } | null
  role: string | null
  path: string
}

export default function Layout({ children }: { children: ReactNode }) {
  const { user, role, path } = useShared<Shared>()
  const { t } = useI18n()
  const router = useRouter()
  const [palette, setPalette] = useState(false)
  const [shortcuts, setShortcuts] = useState(false)
  const manages = role === "owner" || role === "admin"
  const writes = Boolean(user && role && role !== "viewer")
  const groups = nav.map((g) => ({ ...g, items: g.items.filter((item) => !item.manage || manages) }))
  const here = navItemOf(path)?.href
  useBellWatch(path, writes)
  useCommands(
    user
      ? [
          ...groups.flatMap((g) => g.items).map((item) => ({ id: item.href, label: t("palette.go", { page: t(item.key) }), icon: item.icon, run: () => router.visit(item.href) })),
          { id: "theme-light", label: `${t("user.theme")}: ${t("user.light")}`, icon: SunIcon, run: () => setTheme("light") },
          { id: "theme-dark", label: `${t("user.theme")}: ${t("user.dark")}`, icon: MoonIcon, run: () => setTheme("dark") },
          { id: "shortcuts", label: t("keys.title"), icon: KeyboardIcon, key: "?", run: () => setShortcuts(true) },
        ]
      : [],
    2,
  )
  return (
    <Shell
      name="Support"
      home="/inbox"
      flush={here === "/inbox"}
      extra={writes && <Bell />}
      userItems={
        <>
          <DropdownMenu.Item icon={MagnifyingGlassIcon} onClick={() => setPalette(true)}>{t("palette.title")}</DropdownMenu.Item>
          <DropdownMenu.Item icon={KeyboardIcon} onClick={() => setShortcuts(true)}>{t("keys.title")}</DropdownMenu.Item>
        </>
      }
      nav={groups.map((group) => (
        <Sidebar.Group key={group.key ?? ""}>
          {group.key && <Sidebar.GroupLabel>{t(group.key)}</Sidebar.GroupLabel>}
          <Sidebar.Menu>
            {group.items.map((item) => (
              <Sidebar.MenuItem key={item.href}>
                <Sidebar.MenuButton icon={item.icon} href={item.href} active={item.href === here} tooltip={t(item.key)} aria-current={item.href === here ? "page" : undefined}>{t(item.key)}</Sidebar.MenuButton>
              </Sidebar.MenuItem>
            ))}
          </Sidebar.Menu>
        </Sidebar.Group>
      ))}
    >
      {children}
      {user && (
        <>
          <ShortcutsDialog open={shortcuts} onClose={() => setShortcuts(false)} write={writes} erase={manages} />
          <CommandPalette open={palette} onOpenChange={setPalette} />
        </>
      )}
    </Shell>
  )
}
