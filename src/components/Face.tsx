// Who someone is at a glance: their initials on a colour that is always the
// same for them, or the icon of their company's website.
import { cn } from "@cloudflare/kumo"
import { useEffect, useState } from "react"
import { companyDomain } from "../../lib/sender-domain.ts"
import { Avatar } from "./kit.tsx"

/** `email` is of someone outside; colleagues have none. */
export default function Face({ name, email, size = "sm", className }: { name: string; email?: string | null | undefined; size?: "xs" | "sm"; className?: string }) {
  const domain = companyDomain(email)
  // Only in the browser: an error before React is there would go by unseen.
  const [asked, setAsked] = useState(false)
  const [loaded, setLoaded] = useState<string | null>(null)
  useEffect(() => setAsked(true), [])
  return (
    <span aria-hidden className={cn("relative inline-flex shrink-0", className)}>
      <Avatar name={name} size={size} />
      {asked && domain && <img key={domain} src={`/api/site-icon/${domain}`} alt="" onLoad={() => setLoaded(domain)} className={cn("absolute inset-0 size-full rounded-full bg-white object-contain p-1 ring ring-kumo-line", loaded !== domain && "hidden")} />}
    </span>
  )
}
