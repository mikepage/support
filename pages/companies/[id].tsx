// One company: what we know of it, its people and what they mailed about.
import { Badge, Button, Input, InputArea, LinkButton } from "@cloudflare/kumo"
import { ArrowsClockwiseIcon, GlobeIcon, PencilSimpleIcon, PlusIcon, TrashIcon, TrayIcon, XIcon } from "@phosphor-icons/react"
import { action, useRouter } from "@void/react"
import { useState } from "react"
import { useActions } from "../../src/actions.ts"
import Face from "../../src/components/Face.tsx"
import { Alert, Card, ConfirmDelete, FormDialog, IconButton, Link, MoreMenu, Page, PageHeader } from "../../src/components/kit.tsx"
import { type MessageKey, useI18n } from "../../src/i18n.ts"
import type { Props } from "./[id].server.ts"

const names = ["name", "description", "industry", "phone", "city", "country", "customerNumber"] as const
type Fields = Record<(typeof names)[number], string>

export default function CompanyPage({ company: c, can }: Props) {
  const { t, f, locale } = useI18n()
  const router = useRouter()
  const { act, clear, error, formError, errors, pending } = useActions()
  const params = { id: c.id }
  const [dialog, setDialog] = useState<"edit" | "domain" | "person" | "delete" | null>(null)
  const [reading, setReading] = useState(false)
  const [fields, setFields] = useState<Fields>(c)
  /** The one field of the two small forms: a domain, or a person's address. */
  const [text, setText] = useState("")
  const show = (which: NonNullable<typeof dialog>) => {
    clear()
    setText("")
    setFields(Object.fromEntries(names.map((n) => [n, c[n]])) as Fields)
    setDialog(which)
  }
  const close = () => setDialog(null)
  const save = async (send: Parameters<typeof act>[0]) => {
    if (await act(send)) close()
  }
  const refresh = async () => {
    setReading(true)
    await act(() => action("/companies/:id?refresh", { params }))
    setReading(false)
  }
  const remove = async () => {
    if (await act(() => action("/companies/:id?delete", { params }))) await router.visit("/companies")
  }

  const country = /^[A-Z]{2}$/.test(c.country) ? (new Intl.DisplayNames([locale], { type: "region", fallback: "code" }).of(c.country) ?? "") : c.country
  const known = [
    [t("companies.industry"), c.industry],
    [t("companies.city"), [c.city, country].filter(Boolean).join(", ")],
    [t("companies.phone"), c.phone],
    [t("companies.customerNumber"), c.customerNumber],
    [t("companies.domains"), c.domains.filter((d) => d !== c.domain).join(", ")],
  ].filter(([, value]) => value)
  const read = c.lookedUpAt ? t(c.lookup === "none" ? "companies.noWebsite" : c.lookup === "failed" ? "companies.readFailed" : "companies.read", { date: f.date(c.lookedUpAt) }) : t("companies.notRead")
  const field = (name: keyof Fields, max: number) => ({ label: t(`companies.${name}`), maxLength: max, error: errors[name], value: fields[name], onChange: (e: { target: { value: string } }) => setFields({ ...fields, [name]: e.target.value }) })
  const form = { onClose: close, pending, error: formError }

  return (
    <Page>
      <PageHeader title={c.name} mark={<Face name={c.name} email={`x@${c.domain}`} />} description={c.name === c.domain ? undefined : c.domain}>
        <LinkButton href={`/inbox?view=all&company=${c.id}`} icon={<TrayIcon />}>{t("companies.inInbox")}</LinkButton>
        {can.update && (
          <>
            <Button variant="primary" icon={<PencilSimpleIcon />} onClick={() => show("edit")}>{t("action.edit")}</Button>
            <MoreMenu
              label={t("action.actions")}
              size="base"
              variant="secondary"
              items={[
                { label: t("companies.addDomain"), icon: <GlobeIcon />, onClick: () => show("domain") },
                can.delete && { label: t("action.delete"), icon: <TrashIcon />, danger: true, onClick: () => show("delete") },
              ]}
            />
          </>
        )}
      </PageHeader>
      {!dialog && <Alert>{error}</Alert>}
      <div className="grid items-start gap-6 lg:grid-cols-2">
        <div className="flex min-w-0 flex-col gap-6">
          <Card title={t("companies.info")} actions={can.update && <Button variant="ghost" size="sm" icon={<ArrowsClockwiseIcon />} disabled={pending} onClick={() => void refresh()}>{t(reading ? "companies.reading" : "companies.refresh")}</Button>}>
            {c.description && <p>{c.description}</p>}
            <dl className="grid grid-cols-[auto_minmax(0,1fr)] gap-x-6 gap-y-1.5">
              {known.map(([label, value]) => (
                <div key={label} className="contents">
                  <dt className="text-kumo-subtle">{label}</dt>
                  <dd className="wrap-anywhere">{value}</dd>
                </div>
              ))}
              <dt className="text-kumo-subtle">{t("companies.website")}</dt>
              <dd className="wrap-anywhere"><a href={`https://${c.domain}`} target="_blank" rel="noopener noreferrer" className="text-kumo-link">{c.domain}</a></dd>
            </dl>
            <p className="text-sm text-kumo-subtle">{read}{c.imported && ` ${t("companies.imported")}`}</p>
          </Card>
          <Card title={`${t("companies.people")} (${f.number(c.peopleCount)})`} actions={can.update && <Button variant="ghost" size="sm" icon={<PlusIcon />} onClick={() => show("person")}>{t("companies.addPerson")}</Button>}>
            {c.people.length ? (
              <ul className="flex flex-col gap-2">
                {c.people.map((p) => (
                  <li key={p.id} className="flex items-center gap-2.5">
                    <Face name={p.name ?? p.email} email={p.email} />
                    <Link href={`/inbox?view=all&q=${encodeURIComponent(p.email)}`} className="flex min-w-0 flex-1 flex-col text-kumo-default no-underline hover:underline">
                      <span className="truncate font-medium">{p.name ?? p.email}</span>
                      {p.name && <span className="truncate text-sm text-kumo-subtle">{p.email}</span>}
                    </Link>
                    {can.update && <IconButton label={t("companies.removePerson", { name: p.name ?? p.email })} icon={<XIcon />} disabled={pending} onClick={() => void act(() => action("/companies/:id?leave", { params, data: { id: p.id } }))} />}
                  </li>
                ))}
              </ul>
            ) : (
              <p className="text-kumo-subtle">{t("companies.nobody")}</p>
            )}
          </Card>
        </div>
        <Card title={t("companies.conversations")}>
          {c.conversations.length ? (
            <ul className="flex flex-col divide-y divide-kumo-hairline">
              {c.conversations.map((x) => (
                <li key={x.id} className="flex items-center gap-3 py-2 first:pt-0 last:pb-0">
                  <Link href={`/inbox/${x.id}?view=all&company=${c.id}`} className="flex min-w-0 flex-1 flex-col text-kumo-default no-underline hover:underline">
                    <span className="truncate font-medium">{x.subject}</span>
                    <span className="truncate text-sm text-kumo-subtle">{x.who}</span>
                  </Link>
                  <Badge variant={x.status === "closed" ? "secondary" : "info"}>{t(`view.${x.status}` as MessageKey)}</Badge>
                  <span className="shrink-0 text-sm text-kumo-subtle">{f.date(x.at, { day: "numeric", month: "short" })}</span>
                </li>
              ))}
            </ul>
          ) : (
            <p className="text-kumo-subtle">{t("companies.noMail")}</p>
          )}
        </Card>
      </div>

      <FormDialog {...form} open={dialog === "edit"} title={t("companies.edit")} size="xl" submitLabel={t("action.save")} onSubmit={() => void save(() => action("/companies/:id?update", { params, data: fields }))}>
        <Input {...field("name", 100)} />
        <InputArea rows={3} {...field("description", 400)} />
        <div className="grid gap-4 sm:grid-cols-2">
          <Input {...field("industry", 60)} />
          <Input type="tel" {...field("phone", 40)} />
          <Input {...field("city", 80)} />
          <Input description={t("companies.countryHint")} {...field("country", 60)} />
          <Input {...field("customerNumber", 40)} />
        </div>
        <p className="text-sm text-kumo-subtle">{t("companies.editHint")}</p>
      </FormDialog>
      <FormDialog {...form} open={dialog === "domain"} title={t("companies.addDomain")} submitLabel={t("companies.add")} onSubmit={() => void save(() => action("/companies/:id?domain", { params, data: { domain: text } }))}>
        <Input required label={t("companies.domain")} placeholder="example.com" description={t("companies.addDomainHint")} autoCapitalize="off" error={errors["domain"]} value={text} onChange={(e) => setText(e.target.value)} />
      </FormDialog>
      <FormDialog {...form} open={dialog === "person"} title={t("companies.addPerson")} submitLabel={t("companies.add")} onSubmit={() => void save(() => action("/companies/:id?person", { params, data: { email: text } }))}>
        <Input required type="email" label={t("companies.email")} description={t("companies.addPersonHint")} error={errors["email"]} value={text} onChange={(e) => setText(e.target.value)} />
      </FormDialog>
      <ConfirmDelete {...form} open={dialog === "delete"} title={t("companies.deleteTitle")} onConfirm={() => void remove()}>
        <p>{t("companies.deleteText", { name: c.name })}</p>
      </ConfirmDelete>
    </Page>
  )
}
