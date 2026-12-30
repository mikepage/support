// The signed-out pages' card: a form with its title, and a line below it.
import { Button, LayerCard } from "@cloudflare/kumo"
import type { FormEvent, ReactNode } from "react"
import { Alert } from "./kit.tsx"

export default function AuthCard({ title, error, submit, pending, onSubmit, footer, children }: { title: string; error?: string | null; submit?: string; pending?: boolean; onSubmit?: () => void; footer?: ReactNode; children: ReactNode }) {
  const send = (e: FormEvent) => {
    e.preventDefault()
    onSubmit?.()
  }
  return (
    <LayerCard className="w-[min(24rem,calc(100vw-2rem))]">
      <LayerCard.Primary className="flex flex-col gap-5 p-6">
        <h1 className="flex items-center gap-3 text-xl font-semibold">
          <img src="/favicon.svg" alt="" width={32} height={32} />
          {title}
        </h1>
        {submit ? (
          // method=post keeps the password out of the URL if JavaScript never runs.
          <form method="post" className="flex flex-col gap-4" onSubmit={send}>
            <Alert>{error}</Alert>
            {children}
            <Button type="submit" variant="primary" size="lg" className="w-full justify-center" disabled={pending ?? false}>{submit}</Button>
          </form>
        ) : (
          children
        )}
        {footer && <p className="text-kumo-subtle">{footer}</p>}
      </LayerCard.Primary>
    </LayerCard>
  )
}
