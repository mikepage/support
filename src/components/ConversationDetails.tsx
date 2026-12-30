// The side panel of a conversation: who it is with, and what the team does
// with it: label it, and what is done less often. The rest is in its header.
// On a narrower screen it is in a dialog.
import { Badge, Button, Input } from "@cloudflare/kumo"
import { XIcon } from "@phosphor-icons/react"
import { type FormEvent, type ReactNode, useId, useState } from "react"
import { plainAddress } from "../../lib/mail/threading.ts"
import type { Props } from "../../pages/inbox/[id].server.ts"
import { type Command, tooltip } from "../commands.ts"
import { useI18n } from "../i18n.ts"
import { Link } from "./kit.tsx"

interface Details {
  conversation: Props["conversation"]
  /** Less common ones, as buttons. */
  actions: Command[]
  tags: string[]
  can: boolean
  pending: boolean
  onTag: (tag: string) => void
  onUntag: (tag: string) => void
  onAllow: () => void
}
const Part = ({ title, children }: { title?: string; children: ReactNode }) => (
  <section className="flex flex-col gap-1 text-sm">
    {title && <h3 className="font-semibold">{title}</h3>}
    {children}
  </section>
)

export default function ConversationDetails({ conversation: c, actions, tags, can, pending, onTag, onUntag, onAllow }: Details) {
  const { t, f } = useI18n()
  const id = useId()
  const [tag, setTag] = useState("")
  const add = (e: FormEvent) => {
    e.preventDefault()
    if (tag.trim()) onTag(tag)
    setTag("")
  }
  const { contact, company } = c
  const about = company && [company.industry, company.city].filter(Boolean).join(" · ")
  const chips = c.tags.length > 0 && (
    <div className="flex flex-wrap gap-1">
      {c.tags.map((x) => (
        <Badge key={x} variant="secondary" className="gap-1">
          {x}
          {can && <button type="button" className="cursor-pointer" aria-label={t("conversation.removeTag", { tag: x })} disabled={pending} onClick={() => onUntag(x)}><XIcon size={10} weight="bold" /></button>}
        </Badge>
      ))}
    </div>
  )
  return (
    <div className="flex flex-col gap-5">
      <Part>
        <h2 className="text-base font-semibold wrap-anywhere">{contact.name ?? plainAddress(contact.email)}</h2>
        {contact.name && <p className="wrap-anywhere">{plainAddress(contact.email)}</p>}
        {c.website && <p className="text-kumo-subtle">{t("conversation.website", { website: c.website })}</p>}
        {contact.spam && <p className="flex flex-wrap items-center gap-2">{t("spam.blocked")} {can && <Button size="sm" disabled={pending} onClick={onAllow}>{t("spam.allow")}</Button>}</p>}
        <p className="text-kumo-subtle">{t("conversation.since")}: {f.date(contact.since)}</p>
      </Part>
      {company && (
        <Part title={t("companies.company")}>
          <p><Link href={`/companies/${company.id}`} className="text-kumo-link">{company.name}</Link></p>
          {about && <p className="text-kumo-subtle">{about}</p>}
          {company.description && <p>{company.description}</p>}
          <p className="text-kumo-subtle">{t("companies.summary", { people: company.people, open: company.open })}</p>
        </Part>
      )}
      {can ? (
        <>
          <form data-field="tag" className="flex flex-col gap-2" onSubmit={add}>
            <Input size="sm" label={t("conversation.tags")} placeholder={t("conversation.addTag")} list={`${id}-tags`} maxLength={40} autoComplete="off" value={tag} onChange={(e) => setTag(e.target.value)} />
            <datalist id={`${id}-tags`}>{tags.filter((x) => !c.tags.includes(x)).map((x) => <option key={x} value={x} />)}</datalist>
            {chips}
          </form>
          <div className="flex flex-wrap gap-2">
            {actions.map((a) => <Button key={a.id} size="sm" title={tooltip(a)} icon={a.icon ? <a.icon /> : undefined} aria-haspopup={a.dialog ? "dialog" : undefined} disabled={pending && !a.dialog} onClick={() => void a.run()}>{a.label}</Button>)}
          </div>
        </>
      ) : (
        chips
      )}
      <Part title={t("conversation.earlier")}>
        {c.earlier.length ? (
          <ul className="flex flex-col gap-1">
            {c.earlier.map((e) => (
              <li key={e.id} className="flex justify-between gap-2">
                <Link href={`/inbox/${e.id}?view=all`} className="min-w-0 truncate text-kumo-link">{e.subject}</Link>
                <span className="shrink-0 text-kumo-subtle">{f.date(e.at, { day: "numeric", month: "short" })}</span>
              </li>
            ))}
          </ul>
        ) : (
          <p className="text-kumo-subtle">{t("conversation.noEarlier")}</p>
        )}
      </Part>
    </div>
  )
}
