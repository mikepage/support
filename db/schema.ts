// The app's tables. After changing them: `pnpm db:generate` writes a migration.
// The auth tables come from auth.ts; Void generates those itself.
import type { RuleAction, RuleCondition } from "../lib/schemas.ts"
import { index, integer, primaryKey, sqliteTable, text, uniqueIndex } from "void/schema-d1"

const id = () => text("id").primaryKey().$defaultFn(() => crypto.randomUUID())
const created = () => integer("created_at", { mode: "timestamp_ms" }).notNull().$defaultFn(() => new Date())

/** A shared address, such as support@: mail to it becomes conversations, and replies are sent from it. */
export const mailboxes = sqliteTable("mailboxes", {
  id: id(),
  /** What customers see and write to, and what replies are sent from. Lowercase. */
  address: text("address").notNull().unique(),
  /** Where Cloudflare receives its mail (Email Routing), when `address` itself is with another provider that forwards to this one. */
  inboundAddress: text("inbound_address").notNull().unique(),
  /** The sender's name on replies. */
  name: text("name").notNull(),
  /** Plain text under every reply. */
  signature: text("signature").notNull().default(""),
  /** The same with a picture and links, for the HTML of a mail. Empty: the plain text. */
  signatureHtml: text("signature_html").notNull().default(""),
  /** The websites whose visitors may chat with this mailbox (lib/widget.ts), as origins: "https://www.example.com". */
  websites: text("websites", { mode: "json" }).$type<string[]>().notNull().default([]),
  createdAt: created(),
})

/** What a company's fields come from. A person's word beats an import's, and that beats the website's (lib/companies.ts). */
export type CompanySources = Partial<Record<"name" | "description" | "industry" | "phone" | "city" | "country" | "customerNumber", "person" | "import" | "website">>

/** The company behind a mail address, made from its domain (lib/companies.ts). Public mail such as gmail.com has none. */
export const companies = sqliteTable("companies", {
  id: id(),
  /** The one it was made from, and whose website is read. All of them: company_domains. */
  domain: text("domain").notNull().unique(),
  /** The domain until someone or something knows better. */
  name: text("name").notNull(),
  description: text("description").notNull().default(""),
  industry: text("industry").notNull().default(""),
  phone: text("phone").notNull().default(""),
  city: text("city").notNull().default(""),
  /** ISO 3166-1 alpha-2 when known, else as an import wrote it. */
  country: text("country").notNull().default(""),
  /** The number in your own books. */
  customerNumber: text("customer_number").notNull().default(""),
  sources: text("sources", { mode: "json" }).$type<CompanySources>().notNull().default({}),
  /** How reading its website went the last time (lib/company-info.ts). `none`: no website there. */
  lookup: text("lookup", { enum: ["found", "none", "failed"] }),
  lookedUpAt: integer("looked_up_at", { mode: "timestamp_ms" }),
  createdAt: created(),
})

/** The mail domains of a company. Without a company: someone deleted it, so it isn't made again. */
export const companyDomains = sqliteTable("company_domains", { domain: text("domain").primaryKey(), companyId: text("company_id").references(() => companies.id) }, (t) => [index("company_domains_company_idx").on(t.companyId)])

/** Everyone who wrote to a mailbox or was written to, by address. */
export const contacts = sqliteTable("contacts", {
  id: id(),
  /** Lowercase. */
  email: text("email").notNull().unique(),
  name: text("name"),
  /** Set after a hard bounce, repeated soft bounces or a spam complaint: no mail goes out until someone lifts it. */
  blocked: text("blocked", { enum: ["hard_bounce", "soft_bounce", "complaint"] }),
  /** Someone blocked this sender: what they mail goes to Spam. The other way around from `blocked`. */
  spam: integer("spam", { mode: "boolean" }).notNull().default(false),
  companyId: text("company_id").references(() => companies.id),
  /** Their domain was looked at once. After that only a person moves them, so who is taken out of a company stays out. */
  companyChecked: integer("company_checked", { mode: "boolean" }).notNull().default(false),
  createdAt: created(),
}, (t) => [index("contacts_company_idx").on(t.companyId)])

export const conversations = sqliteTable(
  "conversations",
  {
    id: id(),
    mailboxId: text("mailbox_id").notNull().references(() => mailboxes.id),
    contactId: text("contact_id").notNull().references(() => contacts.id),
    subject: text("subject").notNull(),
    /** The last message's first line. */
    preview: text("preview").notNull().default(""),
    /** `snoozed` counts as open once snoozedUntil has passed (lib/conversations.ts). */
    status: text("status", { enum: ["open", "snoozed", "closed", "spam"] }).notNull().default("open"),
    snoozedUntil: integer("snoozed_until", { mode: "timestamp_ms" }),
    /** A user's id; Better Auth's tables aren't in this file. */
    assigneeId: text("assignee_id"),
    unread: integer("unread", { mode: "boolean" }).notNull().default(false),
    lastMessageAt: integer("last_message_at", { mode: "timestamp_ms" }).notNull(),
    /** Of an imported one: "zendesk:123", and when it last changed there (lib/import). */
    externalId: text("external_id").unique(),
    externalUpdatedAt: integer("external_updated_at", { mode: "timestamp_ms" }),
    /** The website (its origin) where a visitor started it in the chat widget. Null: not from the widget. */
    website: text("website"),
    /** Of one from the widget: the SHA-256 of the token that opens it there (lib/widget.ts). Never the token. */
    visitorHash: text("visitor_hash").unique(),
    createdAt: created(),
  },
  (t) => [index("conversations_last_idx").on(t.lastMessageAt, t.id), index("conversations_contact_idx").on(t.contactId, t.mailboxId)],
)

export const messages = sqliteTable(
  "messages",
  {
    id: id(),
    conversationId: text("conversation_id").notNull().references(() => conversations.id),
    mailboxId: text("mailbox_id").notNull().references(() => mailboxes.id),
    /** in: received; out: sent; note: only the team sees it. */
    direction: text("direction", { enum: ["in", "out", "note"] }).notNull(),
    /** Who wrote it, for out and note: a user's id. */
    authorId: text("author_id"),
    /** Who wrote an imported out or note: they may have no account here. */
    authorName: text("author_name"),
    fromEmail: text("from_email"),
    fromName: text("from_name"),
    /** Where an answer goes, when the mail's Reply-To isn't its sender (a website's contact form). */
    replyTo: text("reply_to"),
    toEmail: text("to_email"),
    /** Who else it is for. Of a received mail: everyone in its To and Cc but the sender and us. */
    cc: text("cc", { mode: "json" }).$type<string[]>().notNull().default([]),
    /** Of a sent mail: who got a copy without the others knowing. Only the team sees this. */
    bcc: text("bcc", { mode: "json" }).$type<string[]>().notNull().default([]),
    /** Of a mail we sent on to someone: the message in it. It is no answer to the customer, who never sees it. `text` is what we wrote above it. */
    forwardOf: text("forward_of"),
    /** For search and the preview. The whole body is in R2 under bodyKey when it is large. */
    text: text("text").notNull().default(""),
    html: text("html"),
    bodyKey: text("body_key"),
    /** The mail's Message-ID, with its angle brackets. Null on a received message: typed in the chat widget, or imported. */
    messageId: text("message_id"),
    /** The References header to send with an answer to this message. */
    references: text("references"),
    /** In a sent mail's Reply-To address, so the answer finds its conversation (lib/mail/threading.ts). */
    threadToken: text("thread_token").unique(),
    /** Of a sent mail. queued: it goes out at sendAt, and its writer can still take it back. unknown: Cloudflare didn't answer, it may have gone out. */
    status: text("status", { enum: ["queued", "sending", "sent", "failed", "unknown", "bounced", "complained"] }),
    /** Only while it is queued. */
    sendAt: integer("send_at", { mode: "timestamp_ms" }),
    error: text("error"),
    /** Whether SPF or DKIM passed for the sender's own domain, per Cloudflare. False: the sender may be forged. Null: not received here. */
    authentic: integer("authentic", { mode: "boolean" }),
    /** Of a received mail: a machine sent it (out of office, newsletter). Of a sent one: a rule did. */
    automatic: integer("automatic", { mode: "boolean" }).notNull().default(false),
    externalId: text("external_id").unique(),
    createdAt: created(),
  },
  (t) => [
    index("messages_conversation_idx").on(t.conversationId, t.createdAt),
    // A repeated delivery is dropped; the same mail to two mailboxes is not.
    uniqueIndex("messages_message_id_idx").on(t.mailboxId, t.messageId),
    index("messages_send_at_idx").on(t.sendAt),
    index("messages_to_idx").on(t.toEmail, t.createdAt),
  ],
)

export const attachments = sqliteTable(
  "attachments",
  {
    id: id(),
    messageId: text("message_id").notNull().references(() => messages.id),
    filename: text("filename").notNull(),
    contentType: text("content_type").notNull(),
    size: integer("size").notNull(),
    /** In R2. */
    key: text("key").notNull(),
    /** For an image the HTML shows as cid:… */
    contentId: text("content_id"),
  },
  (t) => [index("attachments_message_idx").on(t.messageId)],
)

/** A tag is only its name: it exists while a conversation has it. */
export const conversationTags = sqliteTable(
  "conversation_tags",
  { conversationId: text("conversation_id").notNull().references(() => conversations.id), tag: text("tag").notNull() },
  (t) => [primaryKey({ columns: [t.conversationId, t.tag] }), index("conversation_tags_tag_idx").on(t.tag)],
)

/** A conversation that was put into another one (lib/triage.ts), so a link to it and a next import still find it. */
export const merges = sqliteTable(
  "merges",
  {
    /** Of the conversation that is gone. */
    id: text("id").primaryKey(),
    conversationId: text("conversation_id").notNull().references(() => conversations.id),
    externalId: text("external_id").unique(),
    externalUpdatedAt: integer("external_updated_at", { mode: "timestamp_ms" }),
    /** Who did it. */
    userId: text("user_id").notNull(),
    createdAt: created(),
  },
  (t) => [index("merges_conversation_idx").on(t.conversationId)],
)

/** Who is writing an answer, and when they last typed (lib/conversations.ts). */
export const writers = sqliteTable(
  "writers",
  { conversationId: text("conversation_id").notNull().references(() => conversations.id), userId: text("user_id").notNull(), at: integer("at", { mode: "timestamp_ms" }).notNull() },
  (t) => [primaryKey({ columns: [t.conversationId, t.userId] })],
)

/** What someone should look at (lib/notifications.ts). */
export const notifications = sqliteTable(
  "notifications",
  {
    id: id(),
    userId: text("user_id").notNull(),
    conversationId: text("conversation_id").notNull().references(() => conversations.id),
    kind: text("kind", { enum: ["mention", "assigned", "answer"] }).notNull(),
    /** Who did it; null for a rule or the customer. */
    actorId: text("actor_id"),
    createdAt: created(),
    readAt: integer("read_at", { mode: "timestamp_ms" }),
    mailedAt: integer("mailed_at", { mode: "timestamp_ms" }),
  },
  (t) => [index("notifications_user_idx").on(t.userId, t.createdAt), index("notifications_unread_idx").on(t.readAt, t.mailedAt, t.createdAt)],
)

/** What someone chose for themselves. No row: the defaults. */
export const preferences = sqliteTable("preferences", {
  userId: text("user_id").primaryKey(),
  /** A mail about what stays unread. */
  mail: integer("mail", { mode: "boolean" }).notNull().default(true),
})

export const savedReplies = sqliteTable("saved_replies", {
  id: id(),
  title: text("title").notNull(),
  body: text("body").notNull(),
  createdAt: created(),
})

/** What happens by itself (lib/rules.ts). They run in the order of `position`. */
export const rules = sqliteTable("rules", {
  id: id(),
  name: text("name").notNull(),
  position: integer("position").notNull(),
  /** Since when it is on; null: off. A waiting rule leaves mail from before that alone. */
  activeFrom: integer("active_from", { mode: "timestamp_ms" }),
  /** new: a mail that starts a conversation; reply: a later one; waiting: no answer for `hours`. */
  trigger: text("trigger", { enum: ["new", "reply", "waiting"] }).notNull(),
  hours: integer("hours"),
  match: text("match", { enum: ["all", "any"] }).notNull().default("all"),
  conditions: text("conditions", { mode: "json" }).$type<RuleCondition[]>().notNull(),
  actions: text("actions", { mode: "json" }).$type<RuleAction[]>().notNull(),
  /** Later rules are left out once this one matched. */
  last: integer("last", { mode: "boolean" }).notNull().default(false),
  createdAt: created(),
})

/** A shared view on the inbox (lib/views.ts). An empty filter lets everything through. */
export const savedViews = sqliteTable("saved_views", {
  id: id(),
  /** Empty for one on waiting mail: then its name says how long, in the reader's language. */
  name: text("name").notNull(),
  position: integer("position").notNull(),
  mailboxes: text("mailboxes", { mode: "json" }).$type<string[]>().notNull(),
  tags: text("tags", { mode: "json" }).$type<string[]>().notNull(),
  withoutTags: text("without_tags", { mode: "json" }).$type<string[]>().notNull(),
  /** User ids, and "nobody" for what isn't assigned. */
  assignees: text("assignees", { mode: "json" }).$type<string[]>().notNull(),
  /** Only where the customer has waited this long for an answer. */
  hours: integer("hours"),
  createdAt: created(),
})

/** A rule that matched a mail: once per mail, and what went wrong. */
export const ruleRuns = sqliteTable(
  "rule_runs",
  {
    ruleId: text("rule_id").notNull().references(() => rules.id, { onDelete: "cascade" }),
    messageId: text("message_id").notNull().references(() => messages.id),
    conversationId: text("conversation_id").notNull().references(() => conversations.id),
    at: integer("at", { mode: "timestamp_ms" }).notNull(),
    /** A code: `rules.problem.<code>` in src/messages.ts. */
    problem: text("problem", { enum: ["PERSON_GONE", "REPLY_GONE", "NOT_SENT", "FAILED"] }),
  },
  (t) => [primaryKey({ columns: [t.ruleId, t.messageId] }), index("rule_runs_conversation_idx").on(t.conversationId, t.ruleId)],
)

/** A customer whose data was removed (lib/erase.ts): that it was done, and by whom. Never the address, only its SHA-256. */
export const erasures = sqliteTable(
  "erasures",
  {
    id: id(),
    emailHash: text("email_hash").notNull(),
    userId: text("user_id").notNull(),
    conversations: integer("conversations").notNull(),
    messages: integer("messages").notNull(),
    at: created(),
  },
  (t) => [index("erasures_email_idx").on(t.emailHash)],
)

/** A run that copies conversations from another tool (lib/import), a page at a time through queues/imports.ts. */
export const imports = sqliteTable("imports", {
  id: id(),
  source: text("source", { enum: ["intercom", "front", "zendesk"] }).notNull(),
  mailboxId: text("mailbox_id").notNull().references(() => mailboxes.id),
  status: text("status", { enum: ["running", "done", "failed", "stopped"] }).notNull().default("running"),
  /** Where the next page starts, in the source's own terms. */
  cursor: text("cursor"),
  /** Conversations new here, or with new messages. */
  imported: integer("imported").notNull().default(0),
  /** Already here and unchanged. */
  unchanged: integer("unchanged").notNull().default(0),
  /** Left out: no email address to file them under, or no messages. */
  skipped: integer("skipped").notNull().default(0),
  /** Attachments that could not be downloaded. */
  missingFiles: integer("missing_files").notNull().default(0),
  error: text("error"),
  createdAt: created(),
  updatedAt: integer("updated_at", { mode: "timestamp_ms" }).notNull().$defaultFn(() => new Date()).$onUpdateFn(() => new Date()),
})
