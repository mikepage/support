// The chat widget. A website loads it with one tag, made on the Mailboxes page:
//
//   <script async src="https://…/widget.js" data-mailbox="support@example.com"></script>
//
// Optional: data-lang="nl" (else the page's language), and the CSS variable
// --support-chat-color on the page for the button and the visitor's messages.
//
// Plain JavaScript, served as it is: it runs on other people's websites, so no
// build and no framework, and it lives in a shadow root so the
// page's CSS and its own don't meet. The texts come from the server
// (src/messages.ts, widget.*). Everything a person wrote is set as text, never
// as HTML.
(() => {
  const script = document.currentScript
  const mailbox = script?.dataset.mailbox
  if (!mailbox || window.__supportChat) return
  window.__supportChat = true

  const api = new URL("/api/widget", script.src)
  const lang = script.dataset.lang || document.documentElement.lang || navigator.language
  const storageKey = `support-chat:${mailbox}`

  // The token of the visitor's conversation. Without storage (blocked, private window) it lasts as long as the page.
  let token = null
  try {
    token = localStorage.getItem(storageKey)
  } catch { /* blocked */ }
  const keep = (value) => {
    token = value
    try {
      if (value) localStorage.setItem(storageKey, value)
      else localStorage.removeItem(storageKey)
    } catch { /* blocked */ }
  }

  const call = async (path, { json, ...query } = {}) => {
    const url = new URL(api.pathname + path, api)
    for (const [name, value] of Object.entries({ mailbox, ...query })) url.searchParams.set(name, value)
    const res = await fetch(url, {
      method: json ? "POST" : "GET",
      headers: { ...(json ? { "content-type": "application/json" } : {}), ...(token ? { authorization: `Bearer ${token}` } : {}) },
      ...(json ? { body: JSON.stringify(json) } : {}),
      credentials: "omit",
      referrerPolicy: "no-referrer",
    })
    const body = await res.json().catch(() => ({}))
    if (!res.ok) throw Object.assign(new Error(body.error ?? `HTTP ${res.status}`), { status: res.status, code: body.code })
    return body
  }

  const el = (tag, props = {}, ...children) => {
    const node = document.createElement(tag)
    for (const [name, value] of Object.entries(props)) {
      if (name in node) node[name] = value
      else node.setAttribute(name, value)
    }
    node.append(...children)
    return node
  }

  /** Text with its web addresses as links. */
  const linked = (text) =>
    text.split(/(https?:\/\/[^\s<>"]+[^\s<>".,;:!?)\]])/g).map((part, i) => (i % 2 ? el("a", { href: part, target: "_blank", rel: "noopener noreferrer nofollow", textContent: part }) : part))

  const icon = (path) => {
    const svg = document.createElementNS("http://www.w3.org/2000/svg", "svg")
    svg.setAttribute("viewBox", "0 0 24 24")
    svg.setAttribute("aria-hidden", "true")
    const shape = document.createElementNS("http://www.w3.org/2000/svg", "path")
    shape.setAttribute("d", path)
    svg.append(shape)
    return svg
  }

  const css = `
    :host { all: initial; --accent: var(--support-chat-color, #155dfc); position: fixed; inset-block-end: 1rem; inset-inline-end: 1rem; z-index: 2147483000; font: 16px/1.45 system-ui, sans-serif; color: #111827; }
    *, ::before, ::after { box-sizing: border-box; }
    [hidden] { display: none !important; }
    button, input, textarea { font: inherit; color: inherit; }
    button { cursor: pointer; }
    :focus-visible { outline: 3px solid var(--accent); outline-offset: 2px; }
    svg { width: 1.5rem; height: 1.5rem; fill: none; stroke: currentColor; stroke-width: 2; stroke-linecap: round; stroke-linejoin: round; }
    .launch { position: relative; display: grid; place-items: center; width: 3.5rem; height: 3.5rem; margin-inline-start: auto; border: 0; border-radius: 50%; background: var(--accent); color: #fff; box-shadow: 0 4px 14px rgb(0 0 0 / .25); }
    .launch .dot { position: absolute; inset-block-start: .1rem; inset-inline-end: .1rem; width: .9rem; height: .9rem; border: 2px solid #fff; border-radius: 50%; background: #dc2626; }
    .panel { display: flex; flex-direction: column; width: min(22rem, calc(100vw - 2rem)); max-height: min(34rem, calc(100dvh - 6.5rem)); margin-block-end: .75rem; overflow: hidden; border: 1px solid #e5e7eb; border-radius: .75rem; background: #fff; box-shadow: 0 10px 30px rgb(0 0 0 / .2); }
    header { display: flex; align-items: center; justify-content: space-between; gap: .5rem; padding: .625rem .5rem .625rem 1rem; border-block-end: 1px solid #e5e7eb; }
    h2 { margin: 0; font-size: 1rem; font-weight: 600; overflow-wrap: anywhere; }
    .close { display: grid; place-items: center; width: 2.5rem; height: 2.5rem; border: 0; border-radius: .375rem; background: none; }
    .close:hover { background: #f3f4f6; }
    .body { flex: 1; min-height: 0; overflow-y: auto; padding: 1rem; }
    p { margin: 0; }
    ol { display: flex; flex-direction: column; gap: .75rem; margin: 0; padding: 0; list-style: none; }
    li { max-width: 85%; }
    li.visitor { align-self: flex-end; }
    .who { margin-block-end: .125rem; font-size: .75rem; color: #6b7280; }
    .visitor .who { text-align: end; }
    .text { padding: .5rem .75rem; border-radius: .75rem; background: #f3f4f6; white-space: pre-wrap; overflow-wrap: anywhere; }
    .visitor .text { background: var(--accent); color: #fff; }
    .text a { color: inherit; }
    .note { margin-block-start: .75rem; font-size: .875rem; color: #4b5563; }
    form { display: flex; flex-direction: column; gap: .75rem; padding: 1rem; border-block-start: 1px solid #e5e7eb; }
    label { display: flex; flex-direction: column; gap: .25rem; font-size: .875rem; font-weight: 500; }
    input, textarea { width: 100%; padding: .5rem .625rem; border: 1px solid #9ca3af; border-radius: .375rem; background: #fff; font-size: 1rem; font-weight: 400; }
    textarea { min-height: 4.5rem; resize: vertical; }
    .main { padding: .625rem 1rem; border: 0; border-radius: .375rem; background: var(--accent); color: #fff; font-weight: 600; }
    .main:disabled { opacity: .6; cursor: default; }
    .again { padding: 0 1rem 1rem; }
    .error { font-size: .875rem; color: #b91c1c; }
  `

  const start = async () => {
    const { name, lang: language, texts, files, errors } = await call("", { lang })

    const list = el("ol", { role: "log", "aria-live": "polite" })
    const intro = el("p", { textContent: texts.intro })
    const note = el("p", { className: "note" })
    const body = el("div", { className: "body", tabIndex: 0, role: "region", "aria-label": name }, intro, list, note)
    const email = el("input", { type: "email", name: "email", autocomplete: "email", required: true, maxLength: 254 })
    const emailField = el("label", {}, texts.email, email)
    const text = el("textarea", { name: "message", required: true, maxLength: 5000, rows: 3 })
    const error = el("p", { className: "error", role: "alert" })
    const send = el("button", { type: "submit", className: "main", textContent: texts.send })
    const form = el("form", { noValidate: true }, emailField, el("label", {}, texts.message, text), error, send)
    const fresh = el("button", { type: "button", className: "main", textContent: texts.new })
    const again = el("div", { className: "again" }, fresh)
    const close = el("button", { type: "button", className: "close", title: texts.close, "aria-label": texts.close }, icon("M6 6l12 12M18 6L6 18"))
    const panel = el("section", { className: "panel", role: "dialog", "aria-label": name, hidden: true }, el("header", {}, el("h2", { textContent: name }), close), body, form, again)
    const dot = el("span", { className: "dot", hidden: true })
    const launch = el("button", { type: "button", className: "launch", title: texts.open, "aria-label": texts.open, "aria-expanded": "false" }, icon("M21 12a8 8 0 0 1-11.6 7.1L4 20l1-4.6A8 8 0 1 1 21 12z"), dot)

    const host = el("div", { lang: language })
    const root = host.attachShadow({ mode: "open" })
    // A sheet, not a <style>: a website's Content-Security-Policy may refuse those.
    const sheet = new CSSStyleSheet()
    sheet.replaceSync(css)
    root.adoptedStyleSheets = [sheet]
    root.append(panel, launch)
    document.body.append(host)

    let chat = null
    let seen = null

    const show = (next) => {
      const before = chat?.messages ?? []
      const now = next?.messages ?? []
      // Only what is new, so a screen reader doesn't read all of it again. An
      // answer that was sent on a second try can come in between: then all of it.
      const same = before.length <= now.length && before.every((m, i) => m.at === now[i].at && m.from === now[i].from)
      const answers = next?.messages.filter((m) => m.from === "team").length ?? 0
      // An answer that came while the panel was closed gets a dot. What was there when the page loaded doesn't.
      if (seen !== null && answers > seen && panel.hidden) {
        dot.hidden = false
        launch.setAttribute("aria-label", `${texts.open}. ${texts.newMessage}`)
      }
      seen = answers
      chat = next
      if (!same || now.length > before.length) {
        const item = (m) => el("li", { className: m.from }, el("p", { className: "who", textContent: m.from === "team" ? name : texts.you }), el("div", { className: "text" }, ...linked(m.text)), ...(m.files ? [el("p", { className: "note", textContent: m.files === 1 ? files.one : files.more.replace("#", m.files) })] : []))
        if (!same) list.replaceChildren()
        list.append(...now.slice(list.children.length).map(item))
        body.scrollTop = body.scrollHeight
      }
      intro.hidden = emailField.hidden = Boolean(chat)
      email.required = !chat
      note.textContent = chat?.byMail ? texts.byMail : chat && !answers ? texts.sent : ""
      note.hidden = !note.textContent
      form.hidden = Boolean(chat?.byMail)
      again.hidden = !chat?.byMail
    }

    const read = async () => {
      if (!token) return
      const asked = token
      try {
        const next = await call("/chat")
        if (token === asked) show(next)
      } catch (failure) {
        // Too old, or gone: start over. Anything else may pass.
        if (failure.status === 404 && token === asked) {
          keep(null)
          show(null)
        }
      }
    }

    // Every 5 seconds while someone looks at it, every minute while it is closed, never in a hidden tab.
    let timer
    const poll = () => {
      clearTimeout(timer)
      timer = setTimeout(async () => {
        if (document.visibilityState === "visible") await read()
        poll()
      }, panel.hidden ? 60_000 : 5_000)
    }

    const toggle = (open) => {
      panel.hidden = !open
      launch.setAttribute("aria-expanded", String(open))
      if (open) {
        dot.hidden = true
        launch.setAttribute("aria-label", texts.open)
        body.scrollTop = body.scrollHeight
        ;(chat?.byMail ? fresh : chat ? text : email).focus()
        void read()
      } else launch.focus()
      poll()
    }
    launch.addEventListener("click", () => toggle(panel.hidden))
    close.addEventListener("click", () => toggle(false))
    panel.addEventListener("keydown", (e) => {
      if (e.key === "Escape") toggle(false)
    })

    form.addEventListener("submit", async (e) => {
      e.preventDefault()
      if (send.disabled) return
      error.textContent = ""
      if (!chat && !email.checkValidity()) {
        error.textContent = texts.invalidEmail
        return email.focus()
      }
      if (!text.value.trim()) return text.focus()
      send.disabled = true
      try {
        if (chat) show(await call("/messages", { json: { text: text.value } }))
        else {
          const { token: given, ...next } = await call("/chat", { json: { email: email.value, text: text.value } })
          keep(given)
          show(next)
        }
        text.value = ""
        text.focus()
      } catch (failure) {
        error.textContent = errors[failure.code] ?? texts.failed
        if (failure.status === 404 || failure.status === 409) await read()
      }
      send.disabled = false
    })
    text.addEventListener("keydown", (e) => {
      if (e.key !== "Enter" || e.shiftKey || e.isComposing || !chat) return
      e.preventDefault()
      form.requestSubmit()
    })
    fresh.addEventListener("click", () => {
      keep(null)
      show(null)
      error.textContent = ""
      email.focus()
    })

    show(null)
    seen = null
    await read()
    poll()
  }

  const run = () => start().catch((failure) => console.warn(`Support chat: ${failure.message}`))
  if (document.body) void run()
  else document.addEventListener("DOMContentLoaded", run)
})()
