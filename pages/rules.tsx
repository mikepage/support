// What the inbox does by itself: when, if, then. They run from top to bottom.
import { Badge, Button, Checkbox, Input, InputArea, LayerCard, Switch, Table } from "@cloudflare/kumo"
import { ArrowUpIcon, LightningIcon, PencilSimpleIcon, PlusIcon, TrashIcon, XIcon } from "@phosphor-icons/react"
import { action } from "@void/react"
import { type ReactNode, useState } from "react"
import { ruleFields, ruleOps, ruleTriggers } from "../lib/rule-options.ts"
import type { RuleAction, RuleCondition } from "../lib/schemas.ts"
import { useActions } from "../src/actions.ts"
import { Alert, Choice, ConfirmDelete, Empty, FormDialog, IconButton, MoreMenu, MultiChoice, Page, PageHeader } from "../src/components/kit.tsx"
import { type MessageKey, useI18n } from "../src/i18n.ts"
import type { Props } from "./rules.server.ts"

type Row = Props["rules"][number]
/** One shape for every action, so a row keeps its text while its type changes. */
interface ActionRow {
  type: RuleAction["type"]
  value: string
  people: string[]
}
interface Form {
  id: string | null
  name: string
  trigger: Row["trigger"]
  hours: number | null
  match: Row["match"]
  conditions: RuleCondition[]
  actions: ActionRow[]
  last: boolean
}
const actionTypes: RuleAction["type"][] = ["assign", "share", "tag", "reply", "note", "close"]
const blank: Form = { id: null, name: "", trigger: "new", hours: 24, match: "all", conditions: [], actions: [{ type: "assign", value: "", people: [] }], last: false }

const Part = ({ title, children }: { title: string; children: ReactNode }) => (
  <fieldset className="flex flex-col gap-3 rounded-lg border border-kumo-line p-3">
    <legend className="px-1 font-medium">{title}</legend>
    {children}
  </fieldset>
)
/** A field that may have something wrong with it, for those without room for it themselves. */
const Checked = ({ error, children }: { error: string | undefined; children: ReactNode }) => (
  <div className="flex min-w-0 flex-1 basis-40 flex-col gap-1">
    {children}
    {error && <p className="text-sm text-kumo-danger">{error}</p>}
  </div>
)

export default function Rules({ rules, mailboxes, replies, people, tags, canManage }: Props) {
  const { t } = useI18n()
  const { act, clear, error, formError, errors, pending } = useActions()
  const [open, setOpen] = useState(false)
  const [form, setForm] = useState(blank)
  const [doomed, setDoomed] = useState<Row | null>(null)
  const change = (part: Partial<Form>) => setForm({ ...form, ...part })
  const setCondition = (at: number, part: Partial<RuleCondition>) => change({ conditions: form.conditions.map((c, i) => (i === at ? { ...c, ...part } : c)) })
  const setAction = (at: number, part: Partial<ActionRow>) => change({ actions: form.actions.map((a, i) => (i === at ? { ...a, ...part } : a)) })
  const show = (row?: Row) => {
    clear()
    setForm(row ? { id: row.id, name: row.name, trigger: row.trigger, hours: row.hours ?? 24, match: row.match, last: row.last, conditions: row.conditions, actions: row.actions.map((a) => ({ type: a.type, value: "value" in a ? a.value : "", people: "people" in a ? a.people : [] })) } : blank)
    setOpen(true)
  }
  const save = async () => {
    const { id, ...data } = form
    if (await act(() => (id ? action("/rules?update", { data: { id, ...data } }) : action("/rules?create", { data })))) setOpen(false)
  }
  const remove = async () => {
    const id = doomed?.id
    if (id && (await act(() => action("/rules?delete", { data: { id } })))) setDoomed(null)
  }

  // A rule in words, for the list.
  const nameIn = (list: { id: string; name: string }[], id: string) => list.find((x) => x.id === id)?.name ?? t("rules.gone")
  const conditionText = (c: RuleCondition) => {
    const field = t(`rules.field.${c.field}`)
    if (c.op === "yes" || c.op === "no") return `${field}: ${t(`rules.op.${c.op}`)}`
    return `${field} ${t(`rules.op.${c.op}`)} “${c.field === "mailbox" ? nameIn(mailboxes, c.value) : c.value}”`
  }
  const actionText = (a: RuleAction) => {
    const what = t(`rules.do.${a.type}`)
    if (a.type === "close") return what
    if (a.type === "share") return `${what}: ${a.people.map((id) => nameIn(people, id)).join(", ")}`
    return `${what}: ${a.type === "assign" ? nameIn(people, a.value) : a.type === "reply" ? nameIn(replies, a.value) : a.value}`
  }
  const when = (r: Row) => (r.trigger === "waiting" ? t("rules.whenWaiting", { hours: r.hours ?? 0 }) : t(`rules.when.${r.trigger}`))
  const options = (list: { id: string; name: string }[]) => list.map((x) => ({ value: x.id, label: x.name }))
  const hint = (text: MessageKey) => <p className="text-sm text-kumo-subtle">{t(text)}</p>

  return (
    <Page>
      <PageHeader title={t("rules.title")} description={t("rules.about")}>
        {canManage && <Button variant="primary" icon={<PlusIcon />} onClick={() => show()}>{t("rules.new")}</Button>}
      </PageHeader>
      {!open && !doomed && <Alert>{error}</Alert>}
      {!rules.length ? (
        <Empty icon={<LightningIcon />} title={t("rules.empty")}>{t("rules.emptyText")}</Empty>
      ) : (
        <LayerCard className="overflow-x-auto">
          <Table>
            <caption className="sr-only">{t("rules.title")}</caption>
            <Table.Header>
              <Table.Row>
                <Table.Head>{t("rules.on")}</Table.Head>
                <Table.Head>{t("rules.name")}</Table.Head>
                <Table.Head>{t("rules.does")}</Table.Head>
                <Table.Head>{t("rules.runs")}</Table.Head>
                <Table.Head><span className="sr-only">{t("action.actions")}</span></Table.Head>
              </Table.Row>
            </Table.Header>
            <Table.Body>
              {rules.map((r, i) => (
                <Table.Row key={r.id}>
                  <Table.Cell><Switch size="sm" checked={r.on} disabled={!canManage || pending} aria-label={`${t("rules.on")}: ${r.name}`} onCheckedChange={(on) => void act(() => action("/rules?switch", { data: { id: r.id, on } }))} /></Table.Cell>
                  <Table.Cell className="font-medium">{r.name}</Table.Cell>
                  <Table.Cell>
                    <span className="flex flex-col">
                      <span>{when(r)}</span>
                      {r.conditions.length > 0 && <span className="text-kumo-subtle">{t("rules.if")} {r.conditions.map(conditionText).join(` ${t(r.match === "all" ? "rules.and" : "rules.or")} `)}</span>}
                      <span>→ {r.actions.map(actionText).join(" · ")}{r.last && ` · ${t("rules.stops")}`}</span>
                    </span>
                  </Table.Cell>
                  <Table.Cell>{r.runs} {r.problem && <Badge variant="error">{t(`rules.problem.${r.problem}`)}</Badge>}</Table.Cell>
                  <Table.Cell className="text-right">
                    <MoreMenu
                      label={`${t("action.actions")}: ${r.name}`}
                      items={
                        canManage
                          ? [
                              { label: t("action.edit"), icon: <PencilSimpleIcon />, onClick: () => show(r) },
                              i > 0 && { label: t("rules.raise"), icon: <ArrowUpIcon />, onClick: () => void act(() => action("/rules?raise", { data: { id: r.id } })) },
                              {
                                label: t("action.delete"),
                                icon: <TrashIcon />,
                                danger: true,
                                onClick: () => {
                                  clear()
                                  setDoomed(r)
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
      <FormDialog open={open} onClose={() => setOpen(false)} size="xl" title={t(form.id ? "rules.edit" : "rules.new")} submitLabel={t("action.save")} pending={pending} error={formError} onSubmit={() => void save()}>
        <Input required label={t("rules.name")} maxLength={100} error={errors["name"]} value={form.name} onChange={(e) => change({ name: e.target.value })} />
        <div className="grid gap-4 sm:grid-cols-2">
          <Choice showLabel label={t("rules.when")} value={form.trigger} options={ruleTriggers.map((x) => ({ value: x, label: t(`rules.when.${x}`) }))} onChange={(x) => change({ trigger: x as Form["trigger"] })} />
          {form.trigger === "waiting" && <Input type="number" min={1} max={720} label={t("rules.hours")} error={errors["hours"]} value={form.hours ?? ""} onChange={(e) => change({ hours: e.target.value ? Number(e.target.value) : null })} />}
        </div>
        <Part title={t("rules.if")}>
          {!form.conditions.length && hint("rules.always")}
          {form.conditions.length > 1 && <Choice size="sm" className="w-fit" label={t("rules.if")} value={form.match} options={[{ value: "all", label: t("rules.match.all") }, { value: "any", label: t("rules.match.any") }]} onChange={(x) => change({ match: x as Form["match"] })} />}
          {form.conditions.map((c, i) => (
            <div key={i} className="flex flex-wrap items-start gap-2">
              <Choice size="sm" label={t("rules.fieldLabel")} value={c.field} options={ruleFields.map((x) => ({ value: x, label: t(`rules.field.${x}`) }))} onChange={(x) => setCondition(i, { field: x as RuleCondition["field"], op: ruleOps[x as RuleCondition["field"]][0], value: "" })} />
              <Choice size="sm" label={t("rules.opLabel")} value={c.op} options={ruleOps[c.field].map((x) => ({ value: x, label: t(`rules.op.${x}` as MessageKey) }))} onChange={(x) => setCondition(i, { op: x as RuleCondition["op"] })} />
              <Checked error={errors[`conditions.${i}.value`]}>
                {c.field === "mailbox" ? (
                  <Choice size="sm" label={t("rules.value")} empty={t("rules.choose")} value={c.value} options={options(mailboxes)} onChange={(value) => setCondition(i, { value })} />
                ) : (
                  c.op !== "yes" && c.op !== "no" && <Input size="sm" className="w-full" aria-label={t("rules.value")} {...(c.field === "tag" ? { list: "rule-tags" } : {})} value={c.value} onChange={(e) => setCondition(i, { value: e.target.value })} />
                )}
              </Checked>
              <IconButton label={t("rules.removeCondition")} icon={<XIcon />} onClick={() => change({ conditions: form.conditions.filter((_, at) => at !== i) })} />
            </div>
          ))}
          {form.conditions.some((c) => c.op === "contains" || c.op === "excludes") && hint("rules.comma")}
          {form.conditions.some((c) => c.field === "office") && hint("rules.officeHours")}
          <Button size="sm" className="w-fit" icon={<PlusIcon />} onClick={() => change({ conditions: [...form.conditions, { field: "subject", op: "contains", value: "" }] })}>{t("rules.addCondition")}</Button>
        </Part>
        <Part title={t("rules.then")}>
          <Alert>{errors["actions"]}</Alert>
          {form.actions.map((a, i) => (
            <div key={i} className="flex flex-wrap items-start gap-2">
              <Choice size="sm" label={t("rules.actionLabel")} value={a.type} options={actionTypes.map((x) => ({ value: x, label: t(`rules.do.${x}`) }))} onChange={(x) => setAction(i, { type: x as ActionRow["type"], value: "", people: [] })} />
              <Checked error={errors[`actions.${i}.value`] ?? errors[`actions.${i}.people`]}>
                {(a.type === "assign" || a.type === "reply") && <Choice size="sm" label={t("rules.value")} empty={t("rules.choose")} value={a.value} options={options(a.type === "assign" ? people : replies)} onChange={(value) => setAction(i, { value })} />}
                {a.type === "share" && <MultiChoice size="sm" label={t("rules.value")} options={options(people)} value={a.people} onChange={(people) => setAction(i, { people })} />}
                {a.type === "tag" && <Input size="sm" className="w-full" maxLength={40} list="rule-tags" aria-label={t("rules.value")} value={a.value} onChange={(e) => setAction(i, { value: e.target.value })} />}
                {a.type === "note" && <InputArea rows={2} className="w-full" aria-label={t("rules.value")} value={a.value} onChange={(e) => setAction(i, { value: e.target.value })} />}
              </Checked>
              {form.actions.length > 1 && <IconButton label={t("rules.removeAction")} icon={<XIcon />} onClick={() => change({ actions: form.actions.filter((_, at) => at !== i) })} />}
            </div>
          ))}
          {form.actions.some((a) => a.type === "reply") && hint("rules.replyHint")}
          {form.actions.some((a) => a.type === "share") && hint("rules.shareHint")}
          <Button size="sm" className="w-fit" icon={<PlusIcon />} onClick={() => change({ actions: [...form.actions, { type: "tag", value: "", people: [] }] })}>{t("rules.addAction")}</Button>
        </Part>
        <Checkbox label={t("rules.last")} checked={form.last} onCheckedChange={(last) => change({ last })} />
        <datalist id="rule-tags">{tags.map((x) => <option key={x} value={x} />)}</datalist>
      </FormDialog>
      <ConfirmDelete open={doomed !== null} onClose={() => setDoomed(null)} title={t("rules.deleteTitle")} pending={pending} error={error} onConfirm={() => void remove()}>
        <p>{t("rules.deleteText", { name: doomed?.name ?? "" })}</p>
      </ConfirmDelete>
    </Page>
  )
}
