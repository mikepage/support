// The parts every page uses, on Kumo's components.
import { Banner, Button, Combobox, Dialog, DropdownMenu, Input, LayerCard, Select, cn } from "@cloudflare/kumo"
import { CaretDownIcon, DotsThreeIcon, WarningCircleIcon, XIcon } from "@phosphor-icons/react"
import { Link as VoidLink } from "@void/react"
import { type ComponentProps, type FormEvent, type ReactNode, forwardRef, useEffect, useState } from "react"
import { useI18n } from "../i18n.ts"

// --- Links ------------------------------------------------------------------

type VoidLinkProps = ComponentProps<typeof VoidLink>
/** Void's link, for addresses made at run time. */
export const Link = ({ href, ...rest }: Omit<VoidLinkProps, "href"> & { href: string }) => <VoidLink href={href as "/"} {...(rest as Omit<VoidLinkProps, "href">)} />

/** Kumo's links and link buttons, moving between pages without a full reload (pages/layout.tsx). */
export const AppLink = forwardRef<HTMLAnchorElement, ComponentProps<"a"> & { to?: string }>(({ href, to, ...rest }, ref) => {
  const url = href ?? to ?? ""
  return url.startsWith("/") && !rest.target ? <Link href={url} {...(rest as object)} /> : <a ref={ref} href={url} {...rest} />
})
AppLink.displayName = "AppLink"

// --- Page -------------------------------------------------------------------

/** The title, what goes before and after it, a line on what the page is for, and its main actions on the right. */
export const PageHeader = ({ title, description, mark, after, children }: { title: string; description?: string | undefined; mark?: ReactNode; after?: ReactNode; children?: ReactNode }) => (
  <header className="flex flex-wrap items-start justify-between gap-3">
    <div className="flex min-w-0 flex-1 basis-60 flex-col gap-1">
      <h1 className="flex flex-wrap items-center gap-2.5 text-2xl font-semibold wrap-anywhere">
        {mark}
        {title}
        {after}
      </h1>
      {description && <p className="text-kumo-subtle">{description}</p>}
    </div>
    {children && <div className="flex flex-wrap items-center gap-2">{children}</div>}
  </header>
)

export const Page = ({ narrow, className, children }: { narrow?: boolean; className?: string; children: ReactNode }) => (
  <div className={cn("mx-auto flex w-full min-w-0 flex-col gap-6", narrow ? "max-w-2xl" : "max-w-7xl", className)}>{children}</div>
)

/** What went wrong, or something to know. Nothing without a text. */
export const Alert = ({ variant = "error", children }: { variant?: "error" | "alert" | "default" | "secondary"; children?: ReactNode }) =>
  children ? (
    <div role={variant === "error" ? "alert" : "status"}>
      <Banner size="sm" variant={variant} icon={variant === "error" ? <WarningCircleIcon weight="fill" /> : undefined} description={children} />
    </div>
  ) : null

/** A card with a title. */
export const Card = ({ title, actions, className, children }: { title?: ReactNode; actions?: ReactNode; className?: string; children: ReactNode }) => (
  <LayerCard>
    {title !== undefined && (
      <LayerCard.Secondary className="flex items-center justify-between gap-2">
        <h2 className="min-w-0 font-medium wrap-anywhere">{title}</h2>
        {actions}
      </LayerCard.Secondary>
    )}
    <LayerCard.Primary className={cn("flex flex-col gap-4 p-4", className)}>{children}</LayerCard.Primary>
  </LayerCard>
)

export const Empty = ({ icon, title, children }: { icon: ReactNode; title: string; children?: ReactNode }) => (
  <LayerCard className="flex flex-col items-center gap-2 px-6 py-14 text-center">
    <span className="text-3xl text-kumo-subtle" aria-hidden>{icon}</span>
    <p className="text-lg font-semibold">{title}</p>
    {children && <p className="max-w-md text-kumo-subtle">{children}</p>}
  </LayerCard>
)

/** Links that switch between views of a page, the current one marked. */
export const Switcher = ({ label, items }: { label: string; items: { href: string; label: string; icon?: ReactNode; current: boolean }[] }) => (
  <nav aria-label={label} className="flex w-fit max-w-full gap-0.5 overflow-x-auto rounded-lg bg-kumo-recessed p-0.5">
    {items.map((x) => (
      <Link key={x.href} href={x.href} aria-current={x.current ? "page" : undefined} className={cn("flex items-center gap-1.5 rounded-md px-3 py-1 text-sm font-medium whitespace-nowrap text-kumo-subtle no-underline hover:text-kumo-default", x.current && "bg-kumo-base text-kumo-default shadow-xs ring ring-kumo-line")}>
        {x.icon}
        {x.label}
      </Link>
    ))}
  </nav>
)

// --- People -----------------------------------------------------------------

/** A hue for someone's initials: it follows the name, so they keep it on every page. */
const hueOf = (name: string) => ([...name].reduce((sum, ch) => (sum * 31 + ch.codePointAt(0)!) >>> 0, 0) % 12) * 30
const initials = (name: string) => {
  const words = name.split(/[\s@.]+/).filter(Boolean)
  return ((words[0]?.[0] ?? "?") + (words.length > 1 ? words.at(-1)![0]! : "")).toUpperCase()
}

/** Someone's initials in their colour. Decorative: `named` gives it their name, where the page doesn't show it. */
export const Avatar = ({ name, size = "sm", named }: { name: string; size?: "xs" | "sm" | "md"; named?: boolean }) => (
  <span className="inline-flex shrink-0" title={named ? name : undefined}>
    <span aria-hidden className={cn("grid place-items-center rounded-full font-semibold", { xs: "size-5 text-[9px]", sm: "size-7 text-[11px]", md: "size-9 text-sm" }[size])} style={{ backgroundColor: `hsl(${hueOf(name)} 60% 50% / 0.18)`, color: `light-dark(hsl(${hueOf(name)} 60% 32%), hsl(${hueOf(name)} 65% 76%))` }}>
      {initials(name)}
    </span>
    {named && <span className="sr-only">{name}</span>}
  </span>
)

// --- Buttons ------------------------------------------------------------------

/** Only an icon: its name is the tooltip, with its key when it has one. */
export const IconButton = forwardRef<HTMLButtonElement, { label: string; title?: string; icon: ReactNode; onClick?: () => void; disabled?: boolean; variant?: "ghost" | "secondary"; className?: string; "aria-expanded"?: boolean; "aria-haspopup"?: "dialog" | "menu" | undefined }>(({ label, title, icon, variant = "ghost", disabled = false, ...rest }, ref) => (
  <Button ref={ref} variant={variant} size="sm" shape="square" aria-label={label} title={title ?? label} icon={icon} disabled={disabled} {...rest} />
))
IconButton.displayName = "IconButton"

// --- Menus and dialogs --------------------------------------------------------

export type MenuEntry = { label: string; onClick: () => void; icon?: ReactNode; danger?: boolean; disabled?: boolean } | false | null | undefined | ""

/** The ⋯ button with what can be done to something. Nothing when there is nothing to do. */
export const MoreMenu = ({ label, items, size = "sm", variant = "ghost" }: { label: string; items: MenuEntry[]; size?: "sm" | "base"; variant?: "ghost" | "secondary" }) => {
  const shown = items.filter((x) => !!x)
  if (!shown.length) return null
  return (
    <DropdownMenu>
      <DropdownMenu.Trigger render={<Button variant={variant} size={size} shape="square" aria-label={label} title={label} icon={<DotsThreeIcon weight="bold" />} />} />
      <DropdownMenu.Content>
        {shown.map((x) => (
          <DropdownMenu.Item key={x.label} variant={x.danger ? "danger" : "default"} disabled={x.disabled ?? false} onClick={x.onClick} {...(x.icon ? { icon: x.icon } : {})}>
            {x.label}
          </DropdownMenu.Item>
        ))}
      </DropdownMenu.Content>
    </DropdownMenu>
  )
}

interface DialogProps {
  open: boolean
  onClose: () => void
  title: string
  size?: "sm" | "base" | "lg" | "xl"
  children: ReactNode
}
/** A dialog with a title and a close button. */
export const Modal = ({ open, onClose, title, size = "lg", children }: DialogProps) => {
  const { t } = useI18n()
  return (
    <Dialog.Root open={open} onOpenChange={(o) => !o && onClose()}>
      <Dialog size={size} className="flex max-h-[calc(100dvh-2rem)] flex-col gap-5 overflow-y-auto p-6">
        <div className="flex items-start justify-between gap-4">
          <Dialog.Title className="text-lg font-semibold wrap-anywhere">{title}</Dialog.Title>
          <Dialog.Close render={<Button variant="ghost" size="sm" shape="square" icon={<XIcon />} aria-label={t("shell.close")} />} />
        </div>
        {children}
      </Dialog>
    </Dialog.Root>
  )
}

/** A form in a dialog: the fields, what went wrong, Cancel and the submit button. The parent sends it and closes it when that worked. */
export const FormDialog = ({ onSubmit, submitLabel, pending, disabled, destructive, error, children, ...dialog }: DialogProps & { onSubmit: () => void; submitLabel: string; pending?: boolean; disabled?: boolean; destructive?: boolean; error?: string | null | undefined }) => {
  const { t } = useI18n()
  const submit = (e: FormEvent) => {
    e.preventDefault()
    // React passes a dialog's events on to the page around it.
    e.stopPropagation()
    if (!pending && !disabled) onSubmit()
  }
  return (
    <Modal {...dialog}>
      <form className="flex flex-col gap-4" noValidate onSubmit={submit}>
        <Alert>{error}</Alert>
        {children}
        <div className="flex flex-wrap justify-end gap-2 pt-1">
          <Button onClick={dialog.onClose}>{t("action.cancel")}</Button>
          <Button type="submit" variant={destructive ? "destructive" : "primary"} disabled={Boolean(pending || disabled)}>{submitLabel}</Button>
        </div>
      </form>
    </Modal>
  )
}

/** "Delete …?", with what deleting does. */
export const ConfirmDelete = ({ onConfirm, confirmLabel, ...rest }: DialogProps & { onConfirm: () => void; confirmLabel?: string; pending?: boolean; error?: string | null | undefined }) => {
  const { t } = useI18n()
  return <FormDialog size="base" destructive onSubmit={onConfirm} submitLabel={confirmLabel ?? t("action.delete")} {...rest} />
}

// --- Fields -------------------------------------------------------------------

export interface Option {
  value: string
  label: string
  icon?: ReactNode
}
/** Base UI shows the placeholder for an empty value, and "" can be a choice here. */
const NONE = "__none"
/** Longer lists get a search field. */
const SEARCH_FROM = 12
const OptionLine = ({ option }: { option: Option }) => (
  <span className="flex min-w-0 items-center gap-2">
    {option.icon}
    <span className="truncate">{option.label}</span>
  </span>
)

/** One of a list. `empty` is what no choice is called: with it, the choice can be taken back (""). */
export const Choice = ({ label, showLabel, options, value, onChange, empty, size = "base", disabled, className, description }: { label: string; showLabel?: boolean; options: Option[]; value: string | null; onChange: (value: string) => void; empty?: string; size?: "sm" | "base"; disabled?: boolean; className?: string; description?: string }) => {
  const { t } = useI18n()
  const all = empty === undefined ? options : [{ value: "", label: empty }, ...options]
  const current = all.find((o) => o.value === (value ?? "")) ?? null
  const change = (v: string | null | undefined) => v != null && v !== (value ?? "") && onChange(v)
  if (all.length <= SEARCH_FROM)
    return (
      <Select
        size={size}
        className={cn("min-w-0", showLabel && "w-full", className)}
        {...(showLabel ? { label } : { "aria-label": label })}
        {...(description ? { description } : {})}
        disabled={disabled ?? false}
        value={current ? current.value || NONE : null}
        placeholder="–"
        renderValue={() => (current ? <span className={cn(!current.value && "text-kumo-subtle")}><OptionLine option={current} /></span> : "–")}
        onValueChange={(v) => change(v === NONE ? "" : (v as string | null))}
      >
        {all.map((o) => (
          <Select.Option key={o.value} value={o.value || NONE}>
            <OptionLine option={o} />
          </Select.Option>
        ))}
      </Select>
    )
  return (
    <Combobox<Option> items={all} value={current} size={size} onValueChange={(o) => change((o as Option | null)?.value)} isItemEqualToValue={(a, b) => a.value === b.value} disabled={disabled ?? false} {...(showLabel ? { label } : {})} {...(description ? { description } : {})}>
      <Combobox.TriggerValue aria-label={label} placeholder="–" className={cn("min-w-0", className)}>
        {current ? <OptionLine option={current} /> : <span className="text-kumo-placeholder">–</span>}
      </Combobox.TriggerValue>
      <Combobox.Content>
        <Combobox.Input placeholder={t("action.search")} aria-label={t("action.search")} />
        <Combobox.Empty>{t("action.nothingFound")}</Combobox.Empty>
        <Combobox.List>
          {(o: Option) => (
            <Combobox.Item key={o.value} value={o}>
              <OptionLine option={o} />
            </Combobox.Item>
          )}
        </Combobox.List>
      </Combobox.Content>
    </Combobox>
  )
}

/** Any number of a list, as chips. */
export const MultiChoice = ({ label, showLabel, options, value, onChange, size = "base", disabled }: { label: string; showLabel?: boolean; options: Option[]; value: string[]; onChange: (value: string[]) => void; size?: "sm" | "base"; disabled?: boolean }) => {
  const { t } = useI18n()
  return (
    <Combobox<Option, true> multiple items={options} size={size} value={options.filter((o) => value.includes(o.value))} onValueChange={(v) => onChange((v as Option[]).map((o) => o.value))} isItemEqualToValue={(a, b) => a.value === b.value} disabled={disabled ?? false} {...(showLabel ? { label } : {})}>
      <Combobox.TriggerMultipleWithInput
        className="w-full"
        placeholder={value.length ? "" : t("action.search")}
        aria-label={label}
        renderItem={(o: Option) => <Combobox.Chip key={o.value}>{o.label}</Combobox.Chip>}
      />
      <Combobox.Content className="max-h-64 overflow-y-auto">
        <Combobox.Empty>{t("action.nothingFound")}</Combobox.Empty>
        <Combobox.List>
          {(o: Option) => (
            <Combobox.Item key={o.value} value={o}>
              <OptionLine option={o} />
            </Combobox.Item>
          )}
        </Combobox.List>
      </Combobox.Content>
    </Combobox>
  )
}

/** A day, with a button to clear it. A year that is still being typed isn't a change yet. */
export const DateField = ({ label, value, onChange, disabled, clearLabel }: { label: string; value: string | null; onChange: (value: string | null) => void; disabled?: boolean; clearLabel: string }) => {
  const [typed, setTyped] = useState(value ?? "")
  useEffect(() => setTyped(value ?? ""), [value])
  return (
    <div className="flex items-center gap-1">
      <Input
        type="date"
        size="sm"
        aria-label={label}
        className="min-w-0 flex-1"
        disabled={disabled ?? false}
        value={typed}
        onChange={(e) => {
          const next = e.target.value
          setTyped(next)
          if (next !== (value ?? "") && next >= "1900") onChange(next)
        }}
        onBlur={() => !typed && setTyped(value ?? "")}
      />
      {value && !disabled && <Button variant="ghost" size="sm" shape="square" icon={<XIcon />} aria-label={`${label}: ${clearLabel}`} title={clearLabel} onClick={() => onChange(null)} />}
    </div>
  )
}

/** A heading that folds what is under it. */
export const Fold = ({ open, onToggle, children }: { open: boolean; onToggle: () => void; children: ReactNode }) => (
  <button type="button" aria-expanded={open} onClick={onToggle} className="flex cursor-pointer items-center gap-1.5 rounded-md text-kumo-subtle hover:text-kumo-default">
    <CaretDownIcon size={12} weight="bold" className={cn("transition-transform", !open && "-rotate-90")} />
    {children}
  </button>
)
