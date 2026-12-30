// The Cc and Bcc fields of a mail someone writes (components/mail-parts.tsx).
import { useState } from "react"
import { mostCopies, parseAddresses } from "../lib/mail/recipients.ts"
import { useI18n } from "./i18n.ts"

export const useCopies = (start: string[] = []) => {
  const { t } = useI18n()
  const [cc, setCc] = useState(start.join(", "))
  const [bcc, setBcc] = useState("")
  const [shown, setShown] = useState(start.length > 0)
  const parsed = { cc: parseAddresses(cc), bcc: parseAddresses(bcc) }
  return {
    cc,
    setCc,
    bcc,
    setBcc,
    shown,
    setShown,
    addresses: { cc: parsed.cc.addresses, bcc: parsed.bcc.addresses },
    /** What is wrong with them, in words. */
    problem: () => {
      const wrong = parsed.cc.wrong ?? parsed.bcc.wrong
      if (wrong) return t("copies.wrong", { address: wrong })
      return Math.max(parsed.cc.addresses.length, parsed.bcc.addresses.length) > mostCopies ? t("copies.many", { count: mostCopies }) : null
    },
    fill: (list: string[], hidden: string[] = []) => {
      setCc(list.join(", "))
      setBcc(hidden.join(", "))
      setShown(list.length + hidden.length > 0)
    },
  }
}
export type Copies = ReturnType<typeof useCopies>
