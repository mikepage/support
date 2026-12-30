// The shared addresses. Owners and admins add and change them.
import { Button, Input, InputArea, LayerCard, Table } from "@cloudflare/kumo"
import { AtIcon, PencilSimpleIcon, PlusIcon, TrashIcon } from "@phosphor-icons/react"
import { action } from "@void/react"
import { type ClipboardEvent, useState } from "react"
import { isHtml, pastedSignature, tidy } from "../lib/signature.ts"
import { useActions } from "../src/actions.ts"
import { ConfirmDelete, Empty, FormDialog, MoreMenu, Page, PageHeader } from "../src/components/kit.tsx"
import MailBody from "../src/components/MailBody.tsx"
import { useI18n } from "../src/i18n.ts"
import type { Props } from "./mailboxes.server.ts"

type Row = Props["mailboxes"][number]
const blank = { id: null as string | null, name: "", address: "", inboundAddress: "", signature: "", websites: "" }

export default function Mailboxes({ mailboxes, origin, canManage }: Props) {
  const { t } = useI18n()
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
    if (await act(() => (id ? action("/mailboxes?update", { data: { id, ...data } }) : action("/mailboxes?create", { data })))) setOpen(false)
  }
  const remove = async () => {
    const id = doomed?.id
    if (id && (await act(() => action("/mailboxes?delete", { data: { id } })))) setDoomed(null)
  }
  /** A signature copied from a mail program comes with its layout, picture and links. */
  const paste = (e: ClipboardEvent) => {
    const signature = pastedSignature(e.clipboardData.getData("text/html"), e.clipboardData.getData("text/plain"))
    if (signature === null) return
    e.preventDefault()
    setForm({ ...form, signature })
  }
  /** What a website puts in its pages. The saved address: that is the one the widget can find. */
  const saved = mailboxes.find((b) => b.id === form.id)
  const snippet = saved?.websites ? `<script async src="${origin}/widget.js" data-mailbox="${saved.address}"></script>` : null
  const field = (name: "name" | "address" | "inboundAddress" | "signature" | "websites") => ({ error: errors[name], value: form[name], onChange: (e: { target: { value: string } }) => setForm({ ...form, [name]: e.target.value }) })
  return (
    <Page>
      <PageHeader title={t("mailboxes.title")} description={t("mailboxes.about")}>
        {canManage && <Button variant="primary" icon={<PlusIcon />} onClick={() => show()}>{t("mailboxes.new")}</Button>}
      </PageHeader>
      {!mailboxes.length ? (
        <Empty icon={<AtIcon />} title={t("mailboxes.empty")}>{t("mailboxes.emptyText")}</Empty>
      ) : (
        <LayerCard className="overflow-x-auto">
          <Table>
            <caption className="sr-only">{t("mailboxes.title")}</caption>
            <Table.Header>
              <Table.Row>
                <Table.Head>{t("mailboxes.address")}</Table.Head>
                <Table.Head>{t("mailboxes.name")}</Table.Head>
                <Table.Head>{t("mailboxes.inbound")}</Table.Head>
                <Table.Head><span className="sr-only">{t("action.actions")}</span></Table.Head>
              </Table.Row>
            </Table.Header>
            <Table.Body>
              {mailboxes.map((b) => (
                <Table.Row key={b.id}>
                  <Table.Cell>{b.address}</Table.Cell>
                  <Table.Cell>{b.name}</Table.Cell>
                  <Table.Cell>{b.inboundAddress || b.address}</Table.Cell>
                  <Table.Cell className="text-right">
                    <MoreMenu
                      label={`${t("action.actions")}: ${b.name}`}
                      items={[
                        canManage && { label: t("action.edit"), icon: <PencilSimpleIcon />, onClick: () => show(b) },
                        canManage && {
                          label: t("action.delete"),
                          icon: <TrashIcon />,
                          danger: true,
                          onClick: () => {
                            clear()
                            setDoomed(b)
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
      <FormDialog open={open} onClose={() => setOpen(false)} size="xl" title={t(form.id ? "mailboxes.edit" : "mailboxes.new")} submitLabel={t("action.save")} pending={pending} error={formError} onSubmit={() => void save()}>
        <Input type="email" required label={t("mailboxes.address")} {...field("address")} />
        <Input required label={t("mailboxes.name")} description={t("mailboxes.nameHint")} {...field("name")} />
        <Input type="email" label={t("mailboxes.inbound")} description={t("mailboxes.inboundHint")} {...field("inboundAddress")} />
        <InputArea rows={4} label={t("mailboxes.signature")} description={t("mailboxes.signatureHint")} onPaste={paste} {...field("signature")} />
        {isHtml(form.signature) && <div className="rounded-md border border-dashed border-kumo-line p-2"><MailBody html={tidy(form.signature)} text="" files={[]} own /></div>}
        <InputArea rows={3} label={t("mailboxes.websites")} description={t("mailboxes.websitesHint")} placeholder="https://www.example.com" {...field("websites")} />
        {snippet && (
          <div className="flex flex-col gap-1.5">
            <p>{t("mailboxes.snippet")}</p>
            <pre tabIndex={0} className="overflow-x-auto rounded-md bg-kumo-recessed p-3 text-sm"><code>{snippet}</code></pre>
          </div>
        )}
      </FormDialog>
      <ConfirmDelete open={doomed !== null} onClose={() => setDoomed(null)} title={t("mailboxes.deleteTitle")} pending={pending} error={error} onConfirm={() => void remove()}>
        <p>{t("mailboxes.deleteText", { name: doomed?.name ?? "" })}</p>
      </ConfirmDelete>
    </Page>
  )
}
