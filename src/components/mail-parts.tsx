// What the forms that write a mail share: Cc and Bcc, and the signature.
import { Button, Input } from "@cloudflare/kumo"
import { SignatureIcon, XIcon } from "@phosphor-icons/react"
import type { Copies } from "../copies.ts"
import { useI18n } from "../i18n.ts"
import { IconButton } from "./kit.tsx"
import MailBody from "./MailBody.tsx"

/** Each a line of addresses with commas between them. */
export const CopyFields = ({ copies }: { copies: Copies }) => {
  const { t } = useI18n()
  const shared = { size: "sm", autoComplete: "off", inputMode: "email", placeholder: t("copies.placeholder") } as const
  return (
    <div className="grid gap-3 sm:grid-cols-2">
      <Input {...shared} label={t("copies.cc")} value={copies.cc} onChange={(e) => copies.setCc(e.target.value)} />
      <Input {...shared} label={t("copies.bcc")} value={copies.bcc} onChange={(e) => copies.setBcc(e.target.value)} />
    </div>
  )
}

/** The signature that goes under a mail, as the receiver sees it. It can be left out of this one. */
export const SignatureBlock = ({ text, html, signed, onChange }: { text: string; html: string; signed: boolean; onChange: (signed: boolean) => void }) => {
  const { t } = useI18n()
  if (!text) return null
  if (!signed) return <Button size="sm" className="w-fit" icon={<SignatureIcon />} onClick={() => onChange(true)}>{t("signature.add")}</Button>
  return (
    <div className="flex items-start gap-2 rounded-md border border-dashed border-kumo-line p-2 text-sm text-kumo-subtle">
      <div className="min-w-0 flex-1"><MailBody html={html || null} text={text} files={[]} own /></div>
      <IconButton label={t("signature.remove")} icon={<XIcon />} onClick={() => onChange(false)} />
    </div>
  )
}
