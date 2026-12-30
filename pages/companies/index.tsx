// The companies behind the mail (lib/companies.ts), who we last had contact with first.
import { Button, Input, LayerCard, LinkButton, Table } from "@cloudflare/kumo"
import { BuildingsIcon, PlusIcon, UploadSimpleIcon } from "@phosphor-icons/react"
import { action } from "@void/react"
import { useState } from "react"
import type { CompanyImport } from "../../lib/company-import.ts"
import { useActions, useRefresh } from "../../src/actions.ts"
import Face from "../../src/components/Face.tsx"
import { Empty, FormDialog, Link, Page, PageHeader } from "../../src/components/kit.tsx"
import { useFailure } from "../../src/failure.ts"
import { useI18n } from "../../src/i18n.ts"
import type { Props } from "./index.server.ts"

export default function Companies({ companies, q, page, more, can }: Props) {
  const { t, f } = useI18n()
  const { act, clear, formError, errors, pending } = useActions()
  const [form, setForm] = useState<{ domain: string; name: string } | null>(null)
  const [importing, setImporting] = useState(false)
  const at = (page: number) => {
    const params = new URLSearchParams({ ...(q ? { q } : {}), ...(page > 1 ? { page: String(page) } : {}) }).toString()
    return `/companies${params ? `?${params}` : ""}`
  }
  return (
    <Page>
      <PageHeader title={t("companies.title")} description={t("companies.about")}>
        {can.import && <Button icon={<UploadSimpleIcon />} onClick={() => setImporting(true)}>{t("companies.import")}</Button>}
        {can.create && (
          <Button
            variant="primary"
            icon={<PlusIcon />}
            onClick={() => {
              clear()
              setForm({ domain: "", name: "" })
            }}
          >
            {t("companies.new")}
          </Button>
        )}
      </PageHeader>
      {(companies.length > 0 || q) && (
        <form action="/companies" method="get" role="search" className="max-w-sm">
          <Input key={q} type="search" name="q" className="w-full" defaultValue={q} placeholder={t("companies.search")} aria-label={t("companies.search")} />
        </form>
      )}
      {!companies.length ? (
        <Empty icon={<BuildingsIcon />} title={t(q ? "companies.nothing" : "companies.empty")}>{t(q ? "companies.nothingText" : "companies.emptyText")}</Empty>
      ) : (
        <LayerCard className="overflow-x-auto">
          <Table>
            <caption className="sr-only">{t("companies.title")}</caption>
            <Table.Header>
              <Table.Row>
                <Table.Head>{t("companies.company")}</Table.Head>
                <Table.Head>{t("companies.industry")}</Table.Head>
                <Table.Head>{t("companies.city")}</Table.Head>
                <Table.Head className="text-right">{t("companies.people")}</Table.Head>
                <Table.Head className="text-right">{t("companies.open")}</Table.Head>
                <Table.Head className="text-right">{t("companies.last")}</Table.Head>
              </Table.Row>
            </Table.Header>
            <Table.Body>
              {companies.map((c) => (
                <Table.Row key={c.id}>
                  <Table.Cell>
                    <div className="flex items-center gap-2.5">
                      <Face name={c.name} email={`x@${c.domain}`} />
                      <div className="flex min-w-0 flex-col">
                        <Link href={`/companies/${c.id}`} className="font-medium text-kumo-default no-underline hover:underline">{c.name}</Link>
                        {c.name !== c.domain && <span className="text-xs text-kumo-subtle">{c.domain}</span>}
                      </div>
                    </div>
                  </Table.Cell>
                  <Table.Cell>{c.industry || "–"}</Table.Cell>
                  <Table.Cell>{c.city || "–"}</Table.Cell>
                  <Table.Cell className="text-right tabular-nums">{f.number(c.people)}</Table.Cell>
                  <Table.Cell className="text-right tabular-nums">{f.number(c.open)}</Table.Cell>
                  <Table.Cell className="text-right whitespace-nowrap">{c.lastAt ? f.date(c.lastAt, { day: "numeric", month: "short", year: "numeric" }) : "–"}</Table.Cell>
                </Table.Row>
              ))}
            </Table.Body>
          </Table>
        </LayerCard>
      )}
      {(page > 1 || more) && (
        <nav aria-label={t("companies.pages")} className="flex gap-2">
          {page > 1 && <LinkButton size="sm" rel="prev" href={at(page - 1)}>{t("companies.previous")}</LinkButton>}
          {more && <LinkButton size="sm" rel="next" href={at(page + 1)}>{t("companies.next")}</LinkButton>}
        </nav>
      )}
      {can.create && (
        <FormDialog open={form !== null} onClose={() => setForm(null)} title={t("companies.new")} submitLabel={t("action.save")} pending={pending} error={formError} onSubmit={() => form && void act(() => action("/companies?create", { data: form }))}>
          <Input required label={t("companies.domain")} placeholder="example.com" description={t("companies.domainHint")} autoCapitalize="off" error={errors["domain"]} value={form?.domain ?? ""} onChange={(e) => form && setForm({ ...form, domain: e.target.value })} />
          <Input label={t("companies.name")} maxLength={100} description={t("companies.nameHint")} error={errors["name"]} value={form?.name ?? ""} onChange={(e) => form && setForm({ ...form, name: e.target.value })} />
        </FormDialog>
      )}
      {importing && <Importer onClose={() => setImporting(false)} />}
    </Page>
  )
}

const Importer = ({ onClose }: { onClose: () => void }) => {
  const { t } = useI18n()
  const say = useFailure()
  const refresh = useRefresh()
  const [file, setFile] = useState<File | null>(null)
  const [pending, setPending] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [done, setDone] = useState<CompanyImport | null>(null)
  const upload = async () => {
    if (done) return onClose()
    if (!file) return setError(t("companies.chooseFile"))
    setPending(true)
    setError(null)
    try {
      // Excel on Windows writes no UTF-8: then the letters with accents are unknown ones.
      const bytes = await file.arrayBuffer()
      const text = new TextDecoder().decode(bytes)
      const res = await fetch("/api/companies/import", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ csv: text.includes("\uFFFD") ? new TextDecoder("windows-1252").decode(bytes) : text }) })
      const body: unknown = await res.json()
      if (res.ok) {
        setDone(body as CompanyImport)
        void refresh()
      } else setError(say({ body }))
    } catch (failure) {
      setError(say(failure))
    } finally {
      setPending(false)
    }
  }
  return (
    <FormDialog open onClose={onClose} title={t("companies.importTitle")} submitLabel={t(done ? "companies.close" : "companies.import")} pending={pending} error={error} onSubmit={() => void upload()}>
      {done ? (
        <ul role="status" className="list-disc pl-5">
          {(["created", "updated", "unchanged", "skipped"] as const).map((x) => <li key={x}>{t(`companies.${x}`, { count: done[x] })}</li>)}
        </ul>
      ) : (
        <>
          <p>{t("companies.importText")}</p>
          <label className="flex flex-col gap-1.5">
            <span className="font-medium">{t("companies.file")}</span>
            <input type="file" accept=".csv,text/csv" onChange={(e) => setFile(e.target.files?.[0] ?? null)} />
          </label>
          <p className="text-sm text-kumo-subtle">{t("companies.importAgain")}</p>
        </>
      )}
    </FormDialog>
  )
}
