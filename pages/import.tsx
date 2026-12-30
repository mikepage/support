// Copying conversations from another tool, and how each run went.
import { Badge, Button, LayerCard, Table } from "@cloudflare/kumo"
import { action } from "@void/react"
import { type FormEvent, useEffect, useState } from "react"
import { useActions, useRefresh } from "../src/actions.ts"
import { Alert, Card, Choice, Page, PageHeader } from "../src/components/kit.tsx"
import { type MessageKey, useI18n } from "../src/i18n.ts"
import type { Props } from "./import.server.ts"

const labels = { intercom: "Intercom", front: "Front", zendesk: "Zendesk" }

export default function ImportPage({ sources, mailboxes, runs }: Props) {
  const { t, f } = useI18n()
  const { act, error, pending } = useActions()
  const refresh = useRefresh()
  const [form, setForm] = useState({ source: sources[0] ?? "intercom", mailboxId: mailboxes[0]?.id ?? "" })
  const running = runs.some((r) => r.status === "running")
  useEffect(() => {
    if (!running) return
    const timer = setInterval(() => document.visibilityState === "visible" && void refresh(), 3000)
    return () => clearInterval(timer)
  }, [running, refresh])
  const start = (e: FormEvent) => {
    e.preventDefault()
    void act(() => action("/import?start", { data: form }))
  }
  return (
    <Page>
      <PageHeader title={t("import.title")} description={t("import.about")} />
      <Card>
        <p>{t("import.intro")}</p>
        <Alert>{error}</Alert>
        {!sources.length ? (
          <p className="text-kumo-subtle">{t("import.none")}</p>
        ) : !mailboxes.length ? (
          <p className="text-kumo-subtle">{t("import.needMailbox")}</p>
        ) : (
          <form className="flex flex-col gap-4" onSubmit={start}>
            <div className="grid max-w-xl gap-4 sm:grid-cols-2">
              <Choice showLabel label={t("import.source")} value={form.source} options={sources.map((s) => ({ value: s, label: labels[s] }))} onChange={(source) => setForm({ ...form, source: source as typeof form.source })} />
              <Choice showLabel label={t("import.mailbox")} value={form.mailboxId} options={mailboxes.map((b) => ({ value: b.id, label: b.name }))} onChange={(mailboxId) => setForm({ ...form, mailboxId })} />
            </div>
            <div><Button type="submit" variant="primary" disabled={pending}>{t("import.start")}</Button></div>
          </form>
        )}
      </Card>
      {runs.length > 0 && (
        <LayerCard className="overflow-x-auto">
          <Table>
            <caption className="sr-only">{t("import.runs")}</caption>
            <Table.Header>
              <Table.Row>
                <Table.Head>{t("import.source")}</Table.Head>
                <Table.Head>{t("import.mailbox")}</Table.Head>
                <Table.Head>{t("import.status")}</Table.Head>
                <Table.Head>{t("import.imported")}</Table.Head>
                <Table.Head>{t("import.unchanged")}</Table.Head>
                <Table.Head title={t("import.skippedHint")}>{t("import.skipped")}</Table.Head>
                <Table.Head>{t("import.files")}</Table.Head>
                <Table.Head>{t("import.started")}</Table.Head>
                <Table.Head><span className="sr-only">{t("action.actions")}</span></Table.Head>
              </Table.Row>
            </Table.Header>
            <Table.Body>
              {runs.map((r) => (
                <Table.Row key={r.id}>
                  <Table.Cell>{labels[r.source]}</Table.Cell>
                  <Table.Cell>{r.mailbox}</Table.Cell>
                  <Table.Cell>
                    <Badge variant={r.status === "done" ? "success" : r.status === "running" ? "info" : "secondary"}>{t(`importStatus.${r.status}` as MessageKey)}</Badge>
                    {r.error && <span className="text-kumo-subtle"> {r.error}</span>}
                  </Table.Cell>
                  <Table.Cell>{f.number(r.imported)}</Table.Cell>
                  <Table.Cell>{f.number(r.unchanged)}</Table.Cell>
                  <Table.Cell>{f.number(r.skipped)}</Table.Cell>
                  <Table.Cell>{f.number(r.missingFiles)}</Table.Cell>
                  <Table.Cell className="whitespace-nowrap">{f.dateTime(r.at)}</Table.Cell>
                  <Table.Cell className="text-right">
                    {r.status === "running" && <Button variant="ghost" size="sm" onClick={() => void act(() => action("/import?stop", { data: { id: r.id } }))}>{t("import.stop")}</Button>}
                    {r.status !== "running" && r.status !== "done" && <Button variant="ghost" size="sm" onClick={() => void act(() => action("/import?resume", { data: { id: r.id } }))}>{t("import.resume")}</Button>}
                  </Table.Cell>
                </Table.Row>
              ))}
            </Table.Body>
          </Table>
        </LayerCard>
      )}
    </Page>
  )
}
