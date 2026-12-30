// Texts to insert in an answer.
import { Button, Input, InputArea, LayerCard, Table } from "@cloudflare/kumo"
import { ArrowBendUpLeftIcon, PencilSimpleIcon, PlusIcon, TrashIcon } from "@phosphor-icons/react"
import { action } from "@void/react"
import { useRef, useState } from "react"
import { flushSync } from "react-dom"
import { type Placeholder, placeholders, tokenOf } from "../lib/placeholders.ts"
import { useActions } from "../src/actions.ts"
import { ConfirmDelete, Empty, FormDialog, MoreMenu, Page, PageHeader } from "../src/components/kit.tsx"
import { useI18n } from "../src/i18n.ts"
import type { Props } from "./replies.server.ts"

type Row = Props["replies"][number]
const blank = { id: null as string | null, title: "", body: "" }

export default function Replies({ replies, can }: Props) {
  const { t, locale } = useI18n()
  const { act, clear, error, formError, errors, pending } = useActions()
  const [open, setOpen] = useState(false)
  const [form, setForm] = useState(blank)
  const [doomed, setDoomed] = useState<Row | null>(null)
  const show = (row?: Row) => {
    clear()
    setForm(row ?? blank)
    setOpen(true)
  }
  const save = async () => {
    const { id, ...data } = form
    if (await act(() => (id ? action("/replies?update", { data: { id, ...data } }) : action("/replies?create", { data })))) setOpen(false)
  }
  const remove = async () => {
    const id = doomed?.id
    if (id && (await act(() => action("/replies?delete", { data: { id } })))) setDoomed(null)
  }
  const body = useRef<HTMLTextAreaElement>(null)
  /** Puts a name's place where the cursor is. */
  const place = (kind: Placeholder) => {
    const field = body.current
    if (!field) return
    const start = form.body.slice(0, field.selectionStart) + tokenOf(kind, locale)
    const next = start + form.body.slice(field.selectionEnd)
    flushSync(() => setForm({ ...form, body: next }))
    field.focus()
    field.setSelectionRange(start.length, start.length)
  }
  return (
    <Page>
      <PageHeader title={t("replies.title")} description={t("replies.about")}>
        {can.write && <Button variant="primary" icon={<PlusIcon />} onClick={() => show()}>{t("replies.new")}</Button>}
      </PageHeader>
      {!replies.length ? (
        <Empty icon={<ArrowBendUpLeftIcon />} title={t("replies.empty")}>{t("replies.emptyText")}</Empty>
      ) : (
        <LayerCard className="overflow-x-auto">
          <Table>
            <caption className="sr-only">{t("replies.title")}</caption>
            <Table.Header>
              <Table.Row>
                <Table.Head>{t("replies.name")}</Table.Head>
                <Table.Head>{t("replies.body")}</Table.Head>
                <Table.Head><span className="sr-only">{t("action.actions")}</span></Table.Head>
              </Table.Row>
            </Table.Header>
            <Table.Body>
              {replies.map((r) => (
                <Table.Row key={r.id}>
                  <Table.Cell className="font-medium">{r.title}</Table.Cell>
                  <Table.Cell><span className="line-clamp-2 max-w-2xl text-kumo-subtle">{r.body}</span></Table.Cell>
                  <Table.Cell className="text-right">
                    <MoreMenu
                      label={`${t("action.actions")}: ${r.title}`}
                      items={[
                        can.write && { label: t("action.edit"), icon: <PencilSimpleIcon />, onClick: () => show(r) },
                        can.delete && {
                          label: t("action.delete"),
                          icon: <TrashIcon />,
                          danger: true,
                          onClick: () => {
                            clear()
                            setDoomed(r)
                          },
                        },
                      ]}
                    />
                  </Table.Cell>
                </Table.Row>
              ))}
            </Table.Body>
          </Table>
        </LayerCard>
      )}
      <FormDialog open={open} onClose={() => setOpen(false)} title={t(form.id ? "replies.edit" : "replies.new")} submitLabel={t("action.save")} pending={pending} error={formError} onSubmit={() => void save()}>
        <Input required label={t("replies.name")} error={errors["title"]} value={form.title} onChange={(e) => setForm({ ...form, title: e.target.value })} />
        <InputArea ref={body} rows={8} label={t("replies.body")} error={errors["body"]} value={form.body} onChange={(e) => setForm({ ...form, body: e.target.value })} />
        <div role="group" aria-label={t("replies.insert")} className="flex flex-wrap items-center gap-2 text-sm">
          <span className="text-kumo-subtle">{t("replies.insert")}</span>
          {placeholders.map((kind) => <Button key={kind} size="sm" onClick={() => place(kind)}>{t(`replies.insert.${kind}`)}</Button>)}
          <p className="w-full text-kumo-subtle">{t("replies.insertHint")}</p>
        </div>
      </FormDialog>
      <ConfirmDelete open={doomed !== null} onClose={() => setDoomed(null)} title={t("replies.deleteTitle")} pending={pending} error={error} onConfirm={() => void remove()}>
        <p>{t("replies.deleteText", { title: doomed?.title ?? "" })}</p>
      </ConfirmDelete>
    </Page>
  )
}
