// Totals over a period, for everyone with a role.
import { LayerCard } from "@cloudflare/kumo"
import { useRouter } from "@void/react"
import { Choice, Page, PageHeader, Switcher } from "../src/components/kit.tsx"
import { useI18n } from "../src/i18n.ts"
import type { Props } from "./reports.server.ts"

export default function Reports({ periods, days, mailbox, mailboxes, report }: Props) {
  const { t, f } = useI18n()
  const router = useRouter()
  const at = (change: { days?: number; mailbox?: string | null }) => {
    const next = { days, mailbox, ...change }
    return `/reports?${new URLSearchParams({ days: String(next.days), ...(next.mailbox ? { mailbox: next.mailbox } : {}) })}`
  }
  /** "25 min", "2 h 5 min", "3 d 4 h". */
  const duration = (ms: number) => {
    const minutes = Math.round(ms / 60_000)
    if (minutes < 1) return t("duration.none")
    if (minutes < 60) return t("duration.minutes", { minutes })
    if (minutes < 24 * 60) return t("duration.hours", { hours: Math.floor(minutes / 60), minutes: minutes % 60 })
    const hours = Math.round(minutes / 60)
    return t("duration.days", { days: Math.floor(hours / 24), hours: hours % 24 })
  }
  const stats = [
    { label: t("reports.conversations"), value: f.number(report.conversations), note: t("reports.conversationsNote") },
    { label: t("reports.answers"), value: f.number(report.answers), note: t("reports.answersNote") },
    { label: t("reports.firstAnswer"), value: report.firstAnswer === null ? "–" : duration(report.firstAnswer), note: t(report.firstAnswer === null ? "reports.firstAnswerNone" : "reports.firstAnswerNote") },
    { label: t("reports.waiting"), value: f.number(report.waiting), note: t("reports.waitingNote") },
  ]
  return (
    <Page>
      <PageHeader title={t("reports.title")} description={t("reports.about")}>
        {mailboxes.length > 1 && <Choice size="sm" label={t("inbox.mailbox")} empty={t("inbox.allMailboxes")} value={mailbox} options={mailboxes.map((b) => ({ value: b.id, label: b.name }))} onChange={(id) => void router.visit(at({ mailbox: id || null }))} />}
        <Switcher label={t("reports.period")} items={periods.map((n) => ({ href: at({ days: n }), label: t("reports.days", { days: n }), current: n === days }))} />
      </PageHeader>
      <dl className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
        {stats.map((s) => (
          <LayerCard key={s.label} className="flex flex-col gap-1 p-5">
            <dt className="text-kumo-subtle">{s.label}</dt>
            <dd data-stat className="text-3xl font-semibold tabular-nums">{s.value}</dd>
            <dd className="text-sm text-kumo-subtle">{s.note}</dd>
          </LayerCard>
        ))}
      </dl>
    </Page>
  )
}
