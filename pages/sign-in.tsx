import { Input } from "@cloudflare/kumo"
import { useState } from "react"
import { auth } from "void/client"
import AuthCard from "../src/components/AuthCard.tsx"
import { Link } from "../src/components/kit.tsx"
import { useI18n } from "../src/i18n.ts"
import type { Props } from "./sign-in.server.ts"

export default function SignIn({ next, signUp }: Props) {
  const { t } = useI18n()
  const [email, setEmail] = useState("")
  const [password, setPassword] = useState("")
  const [pending, setPending] = useState(false)
  const [error, setError] = useState<string | null>(null)

  // Better Auth's client posts JSON to /api/auth; it needs JavaScript. A full
  // page load afterwards, so the middleware sees the new session.
  const submit = async () => {
    setPending(true)
    setError(null)
    const { error: failed } = await auth.signIn.email({ email, password })
    setPending(false)
    if (failed) setError(failed.message ?? t("signIn.failed"))
    else location.assign(next)
  }
  return (
    <AuthCard
      title={t("signIn.title")}
      submit={t("signIn.submit")}
      pending={pending}
      error={error}
      onSubmit={() => void submit()}
      footer={signUp && <>{t("signIn.noAccount")} <Link href={next === "/inbox" ? "/sign-up" : `/sign-up?next=${encodeURIComponent(next)}`} className="text-kumo-link">{t("signIn.signUp")}</Link></>}
    >
      <Input label={t("signIn.email")} type="email" name="email" autoComplete="email" required value={email} onChange={(e) => setEmail(e.target.value)} />
      <Input label={t("signIn.password")} type="password" name="password" autoComplete="current-password" required value={password} onChange={(e) => setPassword(e.target.value)} />
    </AuthCard>
  )
}
