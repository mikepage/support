import { Input } from "@cloudflare/kumo"
import { useState } from "react"
import { auth } from "void/client"
import AuthCard from "../src/components/AuthCard.tsx"
import { Link } from "../src/components/kit.tsx"
import { useI18n } from "../src/i18n.ts"
import type { Props } from "./sign-up.server.ts"

export default function SignUp({ next }: Props) {
  const { t } = useI18n()
  const [data, setData] = useState({ name: "", email: "", password: "" })
  const [pending, setPending] = useState(false)
  const [error, setError] = useState<string | null>(null)

  // Better Auth signs the user in as it signs them up: the first user, the owner.
  const submit = async () => {
    setPending(true)
    setError(null)
    const { error: failed } = await auth.signUp.email(data)
    setPending(false)
    if (failed) setError(failed.message ?? t("signUp.failed"))
    else location.assign(next)
  }
  return (
    <AuthCard
      title={t("signUp.title")}
      submit={t("signUp.submit")}
      pending={pending}
      error={error}
      onSubmit={() => void submit()}
      footer={<>{t("signUp.haveAccount")} <Link href={next === "/inbox" ? "/sign-in" : `/sign-in?next=${encodeURIComponent(next)}`} className="text-kumo-link">{t("signUp.signIn")}</Link></>}
    >
      <Input label={t("signUp.name")} name="name" autoComplete="name" required value={data.name} onChange={(e) => setData({ ...data, name: e.target.value })} />
      <Input label={t("signIn.email")} type="email" name="email" autoComplete="email" required value={data.email} onChange={(e) => setData({ ...data, email: e.target.value })} />
      <Input label={t("signIn.password")} type="password" name="password" autoComplete="new-password" minLength={10} description={t("signUp.passwordHint")} required value={data.password} onChange={(e) => setData({ ...data, password: e.target.value })} />
    </AuthCard>
  )
}
