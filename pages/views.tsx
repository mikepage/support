// The shared views on the inbox: what each one shows. They are chosen on top of the list (InboxFrame.tsx).
import { Button, Checkbox, Input, LayerCard, Table } from "@cloudflare/kumo"
import { ArrowUpIcon, PencilSimpleIcon, PlusIcon, StackIcon, TrashIcon } from "@phosphor-icons/react"
import { action } from "@void/react"
import { useState } from "react"
import { useActions } from "../src/actions.ts"
import { Alert, ConfirmDelete, Empty, FormDialog, Link, MoreMenu, MultiChoice, Page, PageHeader } from "../src/components/kit.tsx"
import { useI18n } from "../src/i18n.ts"
import type { Props } from "./views.server.ts"

type Row = Props["views"][number]
// Tags are typed, with commas: a team's tag may not be on any mail yet.
const blank = { id: null as string | null, name: "", mailboxes: [] as string[], tags: "", withoutTags: "", assignees: [] as string[], hours: null as number | null }

export default function Views({ views, mailboxes, people, tags, canManage }: Props) {
  const { t } = useI18n()
  const { act, clear, error, formError, errors, pending } = useActions()
  const [open, setOpen] = useState(false)
  const [form, setForm] = useState(blank)
  const [doomed, setDoomed] = useState<Row | null>(null)
  const change = (part: Partial<typeof blank>) => setForm({ ...form, ...part })
  const show = (row?: Row) => {
    clear()
    setForm(row ? { ...row, tags: row.tags.join(", "), withoutTags: row.withoutTags.join(", ") } : blank)
    setOpen(true)
  }
  const save = async () => {
    const { id, name, mailboxes, tags, withoutTags, assignees, hours } = form
    const data = { name, mailboxes, tags, withoutTags, assignees, hours }
    if (await act(() => (id ? action("/views?update", { data: { id, ...data } }) : action("/views?create", { data })))) setOpen(false)
  }
  const remove = async () => {
    const id = doomed?.id
    if (id && (await act(() => action("/views?delete", { data: { id } })))) setDoomed(null)
  }

  const nameOf = (v: Pick<Row, "name" | "hours">) => v.name || t("views.waiting", { hours: v.hours ?? 0 })
  const nameIn = (list: { id: string; name: string }[], id: string) => list.find((x) => x.id === id)?.name ?? t("rules.gone")
  /** What it shows, in words. */
  const shows = (v: Row) =>
    [
      v.mailboxes.length && `${t("views.mailboxes")}: ${v.mailboxes.map((id) => nameIn(mailboxes, id)).join(", ")}`,
      v.tags.length && `${t("views.tags")}: ${v.tags.join(", ")}`,
      v.withoutTags.length && `${t("views.withoutTags")}: ${v.withoutTags.join(", ")}`,
      v.assignees.length && `${t("views.assignees")}: ${v.assignees.map((id) => (id === "nobody" ? t("views.nobody") : nameIn(people, id))).join(", ")}`,
      v.hours && t("views.waiting", { hours: v.hours }),
    ]
      .filter(Boolean)
      .join(" · ")
  const options = (list: { id: string; name: string }[]) => list.map((x) => ({ value: x.id, label: x.name }))
  return (
    <Page>
      <PageHeader title={t("views.title")} description={t("views.about")}>
        {canManage && <Button variant="primary" icon={<PlusIcon />} onClick={() => show()}>{t("views.new")}</Button>}
      </PageHeader>
      {!open && !doomed && <Alert>{error}</Alert>}
      {!views.length ? (
        <Empty icon={<StackIcon />} title={t("views.empty")}>{t("views.emptyText")}</Empty>
      ) : (
        <LayerCard className="overflow-x-auto">
          <Table>
            <caption className="sr-only">{t("views.title")}</caption>
            <Table.Header>
              <Table.Row>
                <Table.Head>{t("views.name")}</Table.Head>
                <Table.Head>{t("views.shows")}</Table.Head>
                <Table.Head><span className="sr-only">{t("action.actions")}</span></Table.Head>
              </Table.Row>
            </Table.Header>
            <Table.Body>
              {views.map((v, i) => (
                <Table.Row key={v.id}>
                  <Table.Cell><Link className="font-medium text-kumo-default no-underline hover:underline" href={`/inbox?saved=${v.id}`}>{nameOf(v)}</Link></Table.Cell>
                  <Table.Cell className="text-kumo-subtle">{shows(v)}</Table.Cell>
                  <Table.Cell className="text-right">
                    <MoreMenu
                      label={`${t("action.actions")}: ${nameOf(v)}`}
                      items={
                        canManage
                          ? [
                              { label: t("action.edit"), icon: <PencilSimpleIcon />, onClick: () => show(v) },
                              i > 0 && { label: t("rules.raise"), icon: <ArrowUpIcon />, onClick: () => void act(() => action("/views?raise", { data: { id: v.id } })) },
                              {
                                label: t("action.delete"),
                                icon: <TrashIcon />,
                                danger: true,
                                onClick: () => {
                                  clear()
                                  setDoomed(v)
                                },
                              },
                            ]
                          : []
                      }
                    />
                  </Table.Cell>
                </Table.Row>
              ))}
            </Table.Body>
          </Table>
        </LayerCard>
      )}
      <FormDialog open={open} onClose={() => setOpen(false)} title={t(form.id ? "views.edit" : "views.new")} submitLabel={t("action.save")} pending={pending} error={formError} onSubmit={() => void save()}>
        <Input label={t("views.name")} maxLength={60} placeholder={form.hours ? t("views.waiting", { hours: form.hours }) : t("views.namePlaceholder")} error={errors["name"]} value={form.name} onChange={(e) => change({ name: e.target.value })} />
        {mailboxes.length > 1 && <MultiChoice showLabel label={t("views.mailboxes")} options={options(mailboxes)} value={form.mailboxes} onChange={(mailboxes) => change({ mailboxes })} />}
        <Input label={t("views.tags")} description={t("views.tagsHint")} list="view-tags" error={errors["tags"]} value={form.tags} onChange={(e) => change({ tags: e.target.value })} />
        <Input label={t("views.withoutTags")} list="view-tags" error={errors["withoutTags"]} value={form.withoutTags} onChange={(e) => change({ withoutTags: e.target.value })} />
        <MultiChoice showLabel label={t("views.assignees")} options={[{ value: "nobody", label: t("views.nobody") }, ...options(people)]} value={form.assignees} onChange={(assignees) => change({ assignees })} />
        <Checkbox label={t("views.onlyWaiting")} checked={form.hours !== null} onCheckedChange={(yes) => change({ hours: yes ? 24 : null })} />
        {form.hours !== null && <Input type="number" min={1} max={720} label={t("views.hours")} description={t("views.hoursHint")} error={errors["hours"]} value={form.hours || ""} onChange={(e) => change({ hours: Number(e.target.value) })} />}
        <datalist id="view-tags">{tags.map((x) => <option key={x} value={x} />)}</datalist>
      </FormDialog>
      <ConfirmDelete open={doomed !== null} onClose={() => setDoomed(null)} title={t("views.deleteTitle")} pending={pending} error={error} onConfirm={() => void remove()}>
        <p>{t("views.deleteText", { name: doomed ? nameOf(doomed) : "" })}</p>
      </ConfirmDelete>
    </Page>
  )
}
