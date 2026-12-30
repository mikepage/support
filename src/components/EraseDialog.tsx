// Removing a customer's data (lib/erase.ts) in two steps: look up the
// address, then remove what was found.
import { Button, Input } from "@cloudflare/kumo"
import { type FormEvent, useEffect, useState } from "react"
import type { Found } from "../../lib/erase.ts"
import { useFailure } from "../failure.ts"
import { useI18n } from "../i18n.ts"
import { Alert, Modal } from "./kit.tsx"

/** Made anew each time it opens. With an address it looks that up right away. */
export default function EraseDialog({ address = "", onClose, onErased }: { address?: string; onClose: () => void; onErased: () => void }) {
  const { t } = useI18n()
  const say = useFailure()
  const [email, setEmail] = useState(address)
  const [found, setFound] = useState<Found | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [pending, setPending] = useState(false)

  const send = async (path: string): Promise<unknown> => {
    setPending(true)
    setError(null)
    try {
      const res = await fetch(path, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ email }) })
      const body: unknown = await res.json()
      if (res.ok) return body
      setError(res.status === 400 && !(body as { code?: string }).code?.startsWith("NOT_") ? t("settings.invalidEmail") : say({ body }))
    } catch (failure) {
      setError(say(failure))
    } finally {
      setPending(false)
    }
    return null
  }
  const find = async () => {
    if (pending) return
    setFound(null)
    setFound((await send("/api/erase/find")) as Found | null)
  }
  const erase = async () => {
    if (pending || !(await send("/api/erase"))) return
    onClose()
    onErased()
  }
  useEffect(() => {
    if (address) void find()
    // Only when it opens.
  }, [])
  const onSubmit = (e: FormEvent) => {
    e.preventDefault()
    e.stopPropagation()
    if (email.trim() && !found?.found) void find()
  }
  return (
    <Modal open onClose={onClose} title={t("erase.title")}>
      <form className="flex flex-col gap-4" noValidate onSubmit={onSubmit}>
        <Alert>{error}</Alert>
        <Input
          type="email"
          required
          autoComplete="off"
          label={t("erase.email")}
          disabled={pending}
          value={email}
          onChange={(e) => {
            setEmail(e.target.value)
            setFound(null)
          }}
        />
        <div aria-live="polite" className="flex flex-col gap-2">
          {!found && <p className="text-kumo-subtle">{t("erase.hint")}</p>}
          {found && !found.found && <p>{t("erase.none")}</p>}
          {found?.found && (
            <>
              <p>{t("erase.found", { name: found.name ?? email })}</p>
              <ul className="list-disc pl-5">
                <li>{t("erase.conversations", { count: found.conversations })}</li>
                <li>{t("erase.messages", { count: found.messages })}</li>
                <li>{t("erase.files", { count: found.files })}</li>
              </ul>
              {found.company && <p>{t("erase.company", { name: found.company })}</p>}
              {found.others > 0 && <p>{t("erase.others", { count: found.others })}</p>}
              {found.named > 0 && <p>{t("erase.named", { count: found.named })}</p>}
              <p className="text-kumo-subtle">{t("erase.elsewhere")}</p>
              <p className="font-semibold">{t("erase.final")}</p>
            </>
          )}
        </div>
        <div className="flex flex-wrap justify-end gap-2">
          <Button onClick={onClose}>{t("action.cancel")}</Button>
          {found?.found ? <Button variant="destructive" disabled={pending} onClick={() => void erase()}>{t("erase.do")}</Button> : <Button type="submit" variant="primary" disabled={pending || !email.trim()}>{t("erase.find")}</Button>}
        </div>
      </form>
    </Modal>
  )
}
