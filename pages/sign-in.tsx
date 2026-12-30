import { Button, Input } from "@cloudflare/kumo"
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
  /** Asking for a link to set a new password, instead of signing in. */
  const [forgot, setForgot] = useState<"ask" | "sent" | null>(null)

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
  // The answer is the same with and without an account, so nobody can look up who has one.
  const mailLink = async () => {
    setPending(true)
    setError(null)
    const res = await fetch("/api/auth/request-password-reset", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ email, redirectTo: "/reset-password" }) })
    setPending(false)
    if (res.ok) setForgot("sent")
    else setError(t("signIn.forgotFailed"))
  }
  const turn = (to: "ask" | null) => {
    setError(null)
    setForgot(to)
  }
  const back = <Button variant="ghost" size="sm" onClick={() => turn(null)}>{t("signIn.back")}</Button>
  const emailField = <Input label={t("signIn.email")} type="email" name="email" autoComplete="email" required value={email} onChange={(e) => setEmail(e.target.value)} />
  if (forgot === "sent") return <AuthCard title={t("signIn.forgotTitle")} footer={back}><p role="status">{t("signIn.forgotSent")}</p></AuthCard>
  if (forgot) return <AuthCard title={t("signIn.forgotTitle")} submit={t("signIn.forgotSubmit")} pending={pending} error={error} onSubmit={() => void mailLink()} footer={back}>{emailField}</AuthCard>
  return (
    <AuthCard
      title={t("signIn.title")}
      submit={t("signIn.submit")}
      pending={pending}
      error={error}
      onSubmit={() => void submit()}
      footer={signUp ? <>{t("signIn.noAccount")} <Link href={next === "/inbox" ? "/sign-up" : `/sign-up?next=${encodeURIComponent(next)}`} className="text-kumo-link">{t("signIn.signUp")}</Link></> : <Button variant="ghost" size="sm" onClick={() => turn("ask")}>{t("signIn.forgot")}</Button>}
    >
      {emailField}
      <Input label={t("signIn.password")} type="password" name="password" autoComplete="current-password" required value={password} onChange={(e) => setPassword(e.target.value)} />
    </AuthCard>
  )
}
