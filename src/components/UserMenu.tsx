// The menu behind the user's corner of the sidebar: the users, the theme, the
// language and signing out. The language is a cookie (lib/i18n.ts's override);
// without one the pages follow the browser's languages.
import { DropdownMenu } from "@cloudflare/kumo"
import { CircleHalfIcon, GlobeIcon, MoonIcon, SignOutIcon, SunIcon, UsersIcon } from "@phosphor-icons/react"
import { useRouter, useShared } from "@void/react"
import { type ReactNode, useEffect, useState } from "react"
import { auth } from "void/client"
import { i18n, languages, type Locale, type MessageKey, useI18n } from "../i18n.ts"
import { setTheme, type Theme, THEMES, useTheme } from "../theme.ts"
import { Avatar } from "./kit.tsx"

const themeIcons = { light: SunIcon, dark: MoonIcon, system: CircleHalfIcon }

export default function UserMenu({ children }: { /** The app's own items. */ children?: ReactNode }) {
  const { user, role, signOut } = useShared<{ user: { name: string; email: string } | null; role: string | null; signOut: string }>()
  const { t } = useI18n()
  const router = useRouter()
  const theme = useTheme()
  // The language override: "" follows the browser. Read once mounted, so SSR and hydration agree.
  const [chosen, setChosen] = useState<Locale | "">("")
  useEffect(() => setChosen(i18n.override(document.cookie) ?? ""), [])
  if (!user) return null

  const setLanguage = (locale: Locale | "") => {
    document.cookie = i18n.cookie(locale || null)
    setChosen(locale)
    // The loaders and shared data again, in the new language.
    void router.refresh()
  }
  const leave = async () => {
    // Behind Cloudflare Access, on to Access's logout, which would otherwise sign you straight back in.
    await auth.signOut()
    location.assign(signOut)
  }
  const name = user.name || user.email
  return (
    <DropdownMenu>
      <DropdownMenu.Trigger
        render={
          <button type="button" title={t("user.menu")} aria-label={`${t("user.menu")}: ${name}`} className="flex w-full min-w-0 cursor-pointer items-center gap-2.5 rounded-lg p-1 text-left hover:bg-kumo-tint group-data-[state=collapsed]/sidebar:w-auto" />
        }
      >
        <Avatar name={name} />
        <span className="min-w-0 flex-1 group-data-[state=collapsed]/sidebar:hidden">
          <span className="block truncate text-sm font-medium">{name}</span>
          {role && <span className="block truncate text-xs text-kumo-subtle">{["owner", "admin", "member", "viewer"].includes(role) ? t(`role.${role}` as MessageKey) : role}</span>}
        </span>
      </DropdownMenu.Trigger>
      <DropdownMenu.Content align="start" className="min-w-60">
        <div className="px-2 py-1.5">
          <span className="block truncate font-medium">{user.name}</span>
          <span className="block truncate text-xs text-kumo-subtle">{user.email}</span>
        </div>
        <DropdownMenu.Separator />
        <DropdownMenu.Item icon={UsersIcon} onClick={() => void router.visit("/settings")}>{t("settings.users")}</DropdownMenu.Item>
        {children}
        <DropdownMenu.Separator />
        <DropdownMenu.Group>
          <DropdownMenu.Label>{t("user.theme")}</DropdownMenu.Label>
          <DropdownMenu.RadioGroup value={theme} onValueChange={(v) => setTheme(v as Theme)}>
            {THEMES.map((id) => (
              <DropdownMenu.RadioItem key={id} value={id} icon={themeIcons[id]}>
                {t(`user.${id}`)}
                <DropdownMenu.RadioItemIndicator />
              </DropdownMenu.RadioItem>
            ))}
          </DropdownMenu.RadioGroup>
        </DropdownMenu.Group>
        <DropdownMenu.Separator />
        <DropdownMenu.Group>
          <DropdownMenu.Label>{t("user.language")}</DropdownMenu.Label>
          <DropdownMenu.RadioGroup value={chosen} onValueChange={(v) => setLanguage(v as Locale | "")}>
            {[...languages.map((l) => ({ value: l.locale as Locale | "", label: l.label })), { value: "" as const, label: t("user.browser") }].map((l) => (
              <DropdownMenu.RadioItem key={l.value} value={l.value} icon={GlobeIcon}>
                {l.label}
                <DropdownMenu.RadioItemIndicator />
              </DropdownMenu.RadioItem>
            ))}
          </DropdownMenu.RadioGroup>
        </DropdownMenu.Group>
        <DropdownMenu.Separator />
        <DropdownMenu.Item icon={SignOutIcon} variant="danger" onClick={() => void leave()}>{t("user.signOut")}</DropdownMenu.Item>
      </DropdownMenu.Content>
    </DropdownMenu>
  )
}
