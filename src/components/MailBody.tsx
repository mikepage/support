// A mail's body in a frame that can't run scripts or load anything from the
// internet until the reader asks for it. The frame's own content security
// policy is the boundary; taking the addresses out of <img> only avoids
// broken pictures. Plain text needs no frame: React escapes it.
//
// After EmailFlare's HtmlEmailViewer (https://github.com/0xdps/emailflare),
// Elastic License 2.0: lib/mail/LICENSE.emailflare. Changed: pictures inside
// the mail (cid:) are shown from its attachments, and the parts are Kumo's.
import { Button } from "@cloudflare/kumo"
import { useEffect, useRef, useState } from "react"
import { splitQuote } from "../../lib/mail/format.ts"
import { useI18n } from "../i18n.ts"

interface Props {
  html: string | null
  text: string
  files: { id: string; contentId: string | null }[]
  /** Written by us: its pictures show at once. */
  own?: boolean
}
const style = `html{overflow-x:auto;overflow-y:hidden}body{margin:0;padding:1rem;font:14px/1.6 system-ui,sans-serif;color:#101828;background:#fff;overflow-wrap:break-word}img{max-width:100%!important;height:auto!important}table{max-width:100%!important}pre{white-space:pre-wrap}img[data-src]{display:none!important}`

const Html = ({ html, files, own }: { html: string; files: Props["files"]; own: boolean }) => {
  const { t } = useI18n()
  const [showImages, setShowImages] = useState(own)
  // The frame is made in the browser: its policy names the page's origin.
  const [origin, setOrigin] = useState("")
  const [height, setHeight] = useState(80)
  const observer = useRef<ResizeObserver | null>(null)
  useEffect(() => {
    setOrigin(location.origin)
    return () => observer.current?.disconnect()
  }, [])
  const remote = /<(?:img|source)[^>]+src(?:set)?\s*=\s*["']?\s*(?:https?:|\/\/)|url\(\s*["']?(?:https?:|\/\/)/i.test(html)

  const doc = () => {
    let body = html
    for (const file of files) if (file.contentId) body = body.replaceAll(`cid:${file.contentId}`, `${origin}/api/attachments/${file.id}`)
    if (!showImages) body = body.replace(/(<img\b[^>]*?)\ssrc\s*=\s*(["'])((?:https?:)?\/\/.*?)\2/gi, (tag, before: string, quote: string, src: string) => (src.startsWith(`${origin}/api/attachments/`) ? tag : `${before} data-src=${quote}${src}${quote}`))
    const csp = ["default-src 'none'", `img-src data: ${origin}/api/attachments/${showImages ? " https: http:" : ""}`, "style-src 'unsafe-inline'", "base-uri 'none'", "form-action 'none'"].join("; ")
    return `<!doctype html><html><head><meta charset="utf-8"><meta http-equiv="Content-Security-Policy" content="${csp}"><meta name="referrer" content="no-referrer"><base target="_blank"><style>${style}</style></head><body>${body}</body></html>`
  }
  const loaded = (frame: HTMLIFrameElement) => {
    observer.current?.disconnect()
    const body = frame.contentDocument?.body
    if (!body) return
    const measure = () => {
      const root = body.ownerDocument.documentElement
      setHeight(Math.max(48, Math.ceil(body.getBoundingClientRect().height), body.scrollHeight) + (root.scrollWidth > root.clientWidth ? 16 : 0))
    }
    observer.current = new ResizeObserver(measure)
    observer.current.observe(body)
    measure()
  }
  return (
    <>
      {remote && !showImages && (
        <p className="flex flex-wrap items-center gap-2 text-sm text-kumo-subtle">
          {t("message.images")} <Button size="sm" onClick={() => setShowImages(true)}>{t("message.showImages")}</Button>
        </p>
      )}
      {origin && <iframe className="block w-full rounded-md bg-white" title={t("message.body")} srcDoc={doc()} sandbox="allow-popups allow-popups-to-escape-sandbox allow-same-origin" style={{ height }} onLoad={(e) => loaded(e.currentTarget)} />}
    </>
  )
}

const Text = ({ text }: { text: string }) => {
  const { t } = useI18n()
  const [showQuote, setShowQuote] = useState(false)
  const parts = splitQuote(text)
  return (
    <>
      <div className="whitespace-pre-wrap wrap-anywhere">{parts.content}</div>
      {parts.quote && (
        <>
          <Button size="sm" className="w-fit" aria-expanded={showQuote} onClick={() => setShowQuote(!showQuote)}>{t(showQuote ? "message.hideQuote" : "message.showQuote")}</Button>
          {showQuote && <div className="whitespace-pre-wrap text-kumo-subtle wrap-anywhere">{parts.quote}</div>}
        </>
      )}
    </>
  )
}

export default function MailBody({ html, text, files, own = false }: Props) {
  return html ? <Html html={html} files={files} own={own} /> : <Text text={text} />
}
