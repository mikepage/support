// Setting a password from the link a new user (or someone who forgot theirs)
// gets by mail (lib/users.ts). Then on to sign in.
import { Input } from "@cloudflare/kumo"
import { useState } from "react"
import AuthCard from "../src/components/AuthCard.tsx"
import { Alert, Link } from "../src/components/kit.tsx"
import { useI18n } from "../src/i18n.ts"
import type { Props } from "./reset-password.server.ts"

export default function ResetPassword({ token }: Props) {
  const { t } = useI18n()
  const [password, setPassword] = useState("")
  const [pending, setPending] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [done, setDone] = useState(false)

  const submit = async () => {
    setPending(true)
    setError(null)
    const res = await fetch("/api/auth/reset-password", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ newPassword: password, token }) })
    setPending(false)
    if (res.ok) setDone(true)
    else setError(t("password.failed"))
  }
  if (!token) return <AuthCard title={t("password.title")}><Alert>{t("password.invalid")}</Alert></AuthCard>
  if (done) return <AuthCard title={t("password.title")}><p>{t("password.done")} <Link href="/sign-in" className="text-kumo-link">{t("signUp.signIn")}</Link></p></AuthCard>
  return (
    <AuthCard title={t("password.title")} submit={t("password.submit")} pending={pending} error={error} onSubmit={() => void submit()}>
      <Input label={t("signIn.password")} type="password" name="password" autoComplete="new-password" minLength={10} description={t("signUp.passwordHint")} required value={password} onChange={(e) => setPassword(e.target.value)} />
    </AuthCard>
  )
}
