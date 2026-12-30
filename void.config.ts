// The Worker, for Void: `pnpm dev`, the tests and `pnpm run deploy`. Void finds
// the queues, crons and mail handler by their files. DB and STORAGE are written
// out: Void doesn't bind a bucket it only finds in a queue or route.
import { defineConfig } from "void/config"

export default defineConfig({
  worker: { compatibility_date: "2026-10-11", compatibility_flags: ["nodejs_compat"] },
  // A page always shows what was just saved.
  database: { readReplication: false },
  routing: { isr: false },
  head: {
    title: "Support",
    // <html lang> is the page's language, set per request in middleware/01.session.ts.
    meta: [{ charset: "utf-8" }, { name: "viewport", content: "width=device-width, initial-scale=1" }, { name: "robots", content: "noindex" }],
  },
  cloudflare: {
    name: "support",
    // The personal account (the profile in package.json's scripts).
    account_id: "eee4e88ce8e7906927dbf3b285a9cf92",
    routes: [{ pattern: "support.mikepage.nl", custom_domain: true }],
    // Only through the domain, which Cloudflare Access guards.
    workers_dev: false,
    preview_urls: false,
    observability: { enabled: true },
    d1_databases: [{ binding: "DB", database_name: "support", migrations_dir: "db/migrations" }],
    // Nothing goes out under another name, whatever a mailbox says. The same address as MAIL_FROM (env.ts).
    send_email: [{ name: "SEND_EMAIL", allowed_sender_addresses: ["support@mikepage.nl"] }],
    // Attachments and large mails, private: no custom domain, no public URL.
    r2_buckets: [{ binding: "STORAGE", bucket_name: "support-mail", jurisdiction: "eu" }],
    // The chat widget, per visitor's IP address (routes/api/widget/_middleware.ts): all requests, and only those that write.
    ratelimits: [
      { name: "WIDGET_LIMITER", namespace_id: "8790101", simple: { limit: 120, period: 60 } },
      { name: "WIDGET_SEND_LIMITER", namespace_id: "8790102", simple: { limit: 10, period: 60 } },
    ],
    // Claude through AI Gateway (lib/ai.ts). Only in the build that is deployed:
    // it has no local stand-in, and `pnpm dev` would need a Cloudflare sign-in.
    ...(process.env["DEPLOY"] ? { ai: { binding: "AI" } } : {}),
  },
})
