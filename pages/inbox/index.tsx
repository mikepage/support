import InboxFrame from "../../src/components/InboxFrame.tsx"
import { useI18n } from "../../src/i18n.ts"
import type { Props } from "./index.server.ts"

export default function InboxPage({ inbox }: Props) {
  const { t } = useI18n()
  return (
    <>
      <h1 className="sr-only">{t("inbox.title")}</h1>
      <InboxFrame inbox={inbox} />
    </>
  )
}
