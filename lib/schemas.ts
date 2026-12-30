// Input schemas: Void validates requests with them (defineHandler.withValidator),
// in the API routes and the pages' actions alike.
import * as z from "zod"
import { readSignature } from "./signature.ts"
import { mostCopies } from "./mail/recipients.ts"
import { ruleFields, ruleOps, ruleTriggers } from "./rule-options.ts"

const Id = z.string().min(1).max(64)
const Email = z.string().trim().toLowerCase().pipe(z.email("Enter a valid email address").max(254))
const Text = z.string().trim().min(1, "Write something first").max(50_000)

const Copies = z.array(Email).max(mostCopies, "Use at most 20 addresses").optional()

export const IdParams = z.object({ id: Id })

export const views = ["open", "mine", "unassigned", "snoozed", "closed", "all", "spam"] as const
export type View = (typeof views)[number]

export const ConversationList = z.object({
  view: z.enum(views).default("open"),
  mailbox: Id.optional(),
  tag: z.string().max(40).optional(),
  company: Id.optional(),
  /** In the subject, the contact and the messages. */
  q: z.string().max(200).optional(),
  limit: z.coerce.number().int().min(1).max(100).default(50),
  /** From the previous page's `nextCursor`. */
  cursor: z.string().max(100).optional(),
})

export const CompanyList = z.object({ q: z.string().trim().max(200).default(""), page: z.coerce.number().int().min(1).max(1000).default(1) })
const line = (most: number) => z.string().trim().max(most)
export const CompanyInput = z.object({ domain: line(253).min(1, "Enter a domain, such as example.com"), name: line(100).default("") })
export const CompanyFields = z.object({ name: line(100), description: line(1000), industry: line(60), phone: line(40), city: line(80), country: line(60), customerNumber: line(40) })
export const DomainInput = z.object({ domain: line(253).min(1, "Enter a domain, such as example.com") })
/** From an AI client (lib/mcp.ts), which took them from another system. */
export const CompaniesSave = z.object({
  companies: z
    .array(z.object({ domain: line(253).min(1).describe("Their own mail domain, website or mail address"), name: line(100).min(1), ...Object.fromEntries((["description", "industry", "phone", "city", "country", "customerNumber"] as const).map((k) => [k, CompanyFields.shape[k].optional()])) as Record<"description" | "industry" | "phone" | "city" | "country" | "customerNumber", z.ZodOptional<z.ZodString>> }))
    .min(1)
    .max(200),
})
/** The text of a CSV file. */
export const CompanyFile = z.object({ csv: z.string().min(1).max(4_000_000) })

/** The days a report can go back. */
export const periods = [7, 30, 90] as const
export const ReportQuery = z.object({ days: z.coerce.number().pipe(z.literal(periods)).default(7), mailbox: Id.optional() })

export const ConversationStatus = z
  .object({ status: z.enum(["open", "snoozed", "closed", "spam"]), until: z.number().int().max(8.64e15).nullish() })
  .refine((v) => v.status !== "snoozed" || (v.until ?? 0) > Date.now(), { path: ["until"], message: "Pick a time in the future" })

/** Wait a few seconds, so the writer can take it back. Left out: it goes out now. */
const Hold = z.boolean().default(false)

/** With the mailbox's signature under it. */
const Signed = z.boolean().default(true)
export const ReplyInput = z.object({
  text: Text,
  to: Email.optional(),
  /** Left out: nobody. */
  cc: Copies,
  bcc: Copies,
  close: z.boolean().optional(),
  hold: Hold,
  signed: Signed,
  /** Uploaded first, through /api/uploads. */
  files: z.array(z.uuid()).max(20).optional(),
  /** The last mail on the writer's screen: when there is a newer one, they read that first. */
  seen: Id.optional(),
})
/** `read`: all of the caller's own, or those of one conversation. */
export const NotificationsInput = z.object({ read: z.union([z.literal(true), Id]).optional(), mail: z.boolean().optional() })
/** Sends a message of the conversation on to someone. */
export const ForwardInput = z.object({ id: Id, to: Email, cc: Copies, bcc: Copies, text: z.string().trim().max(50_000).default(""), files: z.boolean().default(true), hold: Hold, signed: Signed })
export const TagInput = z.object({ tag: z.string().trim().min(1, "Type a tag").max(40).transform((v) => v.replace(/\s+/g, " ")) })
/** Puts the conversation `from` into this one. */
export const MergeInput = z.object({ from: Id })
export const BlockInput = z.object({ blocked: z.boolean() })
/** One change to the conversations picked in the list: at most a page of them. */
export const BulkInput = z.object({
  ids: z.array(Id).min(1).max(50),
  change: z.discriminatedUnion("type", [
    z.object({ type: z.literal("status"), status: z.enum(["open", "closed", "spam"]) }),
    z.object({ type: z.literal("assign"), assigneeId: Id.nullable() }),
    z.object({ type: z.literal("tag"), tag: TagInput.shape.tag }),
    z.object({ type: z.literal("unread"), unread: z.boolean() }),
  ]),
})
export const NoteInput = z.object({ text: Text })
export const AssignInput = z.object({ assigneeId: Id.nullable() })
export const ComposeInput = z.object({ mailboxId: Id, to: Email, cc: Copies, bcc: Copies, subject: z.string().trim().min(1, "Give the mail a subject").max(300), text: Text, hold: Hold, signed: Signed })

// At most 30 characters before the @ where mail comes in: the thread token goes behind it, and 64 is the limit.
const Inbound = Email.refine((v) => v.split("@")[0]!.length <= 30 && !v.includes("+"), "Use at most 30 characters before the @, without a +")

/** One website per line, kept as origins: "example.com/contact" becomes "https://example.com". Without https only on this machine, for testing. */
const Websites = z
  .string()
  .max(5000)
  .default("")
  .transform((lines, ctx) => {
    const origins = new Set<string>()
    for (const line of lines.split(/[\s,]+/).filter(Boolean)) {
      const given = /^[a-z][a-z0-9+.-]*:\/\//i.test(line) ? line : `https://${line}`
      const url = URL.canParse(given) ? new URL(given) : null
      const local = url?.hostname === "localhost" || url?.hostname === "127.0.0.1"
      if (!url || !(url.protocol === "https:" || (url.protocol === "http:" && local)) || !(local || /^[a-z0-9-]+(\.[a-z0-9-]+)+$/.test(url.hostname))) {
        ctx.addIssue({ code: "custom", message: `Not a website with https: ${line.slice(0, 100)}` })
        return z.NEVER
      }
      origins.add(url.origin)
    }
    return [...origins]
  })

export const MailboxInput = z
  .object({
    address: Email,
    /** Empty: the address itself. */
    inboundAddress: z.union([z.literal(""), Inbound]).default(""),
    name: z.string().trim().min(1, "Give the mailbox a name").max(100),
    /** Plain text or HTML; kept as both (lib/signature.ts). */
    signature: z.string().trim().max(20_000).default(""),
    websites: Websites,
  })
  .transform((v, ctx) => {
    const read = readSignature(v.signature)
    if ("problem" in read) {
      ctx.addIssue({ code: "custom", path: ["signature"], message: read.problem })
      return z.NEVER
    }
    return { ...v, ...read, inboundAddress: v.inboundAddress || v.address }
  })
  .refine((v) => Inbound.safeParse(v.inboundAddress).success, { path: ["address"], message: "Use at most 30 characters before the @, without a +" })
export const SavedReplyInput = z.object({ title: z.string().trim().min(1, "Give the reply a title").max(100), body: Text })

// From a visitor of a website (routes/api/widget): shorter than what the team may write.
const VisitorText = z.string().trim().min(1, "Write something first").max(5000)
export const ChatStart = z.object({ email: Email, text: VisitorText })
export const ChatMessage = z.object({ text: VisitorText })

export const EmailInput = z.object({ email: Email })
export const IdInput = IdParams

const Role = z.enum(["owner", "admin", "member", "viewer"])
export const UserAdd = z.object({ name: z.string().trim().min(1).max(200), email: Email, role: Role })
/** `password` only when it changes; ignored behind Cloudflare Access. */
export const UserUpdate = UserAdd.extend({ id: Id, password: z.string().min(10).max(128).optional() })

export const sources = ["intercom", "front", "zendesk"] as const
export type Source = (typeof sources)[number]
export const ImportInput = z.object({ source: z.enum(sources), mailboxId: Id })

const RuleCondition = z
  .object({ field: z.enum(ruleFields), op: z.enum(["contains", "excludes", "is", "isNot", "yes", "no"]), value: z.string().trim().max(500).default("") })
  .refine((v) => (ruleOps[v.field] as readonly string[]).includes(v.op), { path: ["op"], message: "Choose from the list" })
  // Commas only would match everything or nothing.
  .refine((v) => v.op === "yes" || v.op === "no" || v.value.split(",").some((x) => x.trim()), { path: ["value"], message: "Fill this in" })
const Required = z.string().trim().min(1, "Fill this in")
export const RuleAction = z.discriminatedUnion("type", [
  z.object({ type: z.literal("assign"), value: Required.max(64) }),
  /** To whoever of these people has the fewest open conversations. */
  z.object({ type: z.literal("share"), people: z.array(Id).min(1, "Choose at least one person").max(50) }),
  z.object({ type: z.literal("tag"), value: Required.max(40).transform((v) => v.replace(/\s+/g, " ")) }),
  z.object({ type: z.literal("note"), value: Required.max(5000) }),
  /** A saved reply's id. */
  z.object({ type: z.literal("reply"), value: Required.max(64) }),
  z.object({ type: z.literal("close") }),
])
export type RuleCondition = z.output<typeof RuleCondition>
export type RuleAction = z.output<typeof RuleAction>

const Rule = z.object({
  name: z.string().trim().min(1, "Give the rule a name").max(100),
  trigger: z.enum(ruleTriggers),
  hours: z.number().int().min(1).max(720).nullish(),
  match: z.enum(["all", "any"]),
  conditions: z.array(RuleCondition).max(20),
  actions: z.array(RuleAction).min(1, "Add at least one action").max(10),
  last: z.boolean().default(false),
})
const withHours = <T extends z.ZodType<{ trigger: string; hours?: number | null | undefined }>>(schema: T) => schema.refine((v) => v.trigger !== "waiting" || v.hours, { path: ["hours"], message: "Fill in the hours" })
export const RuleInput = withHours(Rule)
export const RuleUpdate = withHours(Rule.extend({ id: Id }))
export const RuleSwitch = z.object({ id: Id, on: z.boolean() })

export const AssistantInput = z.object({
  /** What the answer should say, in the asker's words. */
  instruction: z.string().trim().max(2000).default(""),
  /** The draft to change. */
  draft: z.string().max(20_000).default(""),
})

// Shared views (lib/views.ts). The lists are short: D1 takes 100 values in a query.
const TagList = z
  .string()
  .max(1000)
  .default("")
  .transform((v) => [...new Set(v.split(",").map((x) => x.trim()).filter(Boolean))])
  .pipe(z.array(z.string().max(40, "A tag has at most 40 characters")).max(20, "Use at most 20 tags"))
const ViewFields = z.object({
  name: z.string().trim().max(60).default(""),
  mailboxes: z.array(Id).max(20).default([]),
  tags: TagList,
  withoutTags: TagList,
  assignees: z.array(Id).max(20).default([]),
  hours: z.number().int().min(1).max(720).nullable().default(null),
})
type ViewValues = z.output<typeof ViewFields>
const named = { check: (v: ViewValues) => Boolean(v.name || v.hours), error: { path: ["name"], message: "Give it a name" } }
const filtered = { check: (v: ViewValues) => Boolean(v.hours || v.mailboxes.length || v.tags.length || v.withoutTags.length || v.assignees.length), error: { path: ["tags"], message: "Choose what it shows: the inbox itself already has everything" } }
export const ViewInput = ViewFields.refine(named.check, named.error).refine(filtered.check, filtered.error)
export const ViewUpdate = ViewFields.extend({ id: Id }).refine(named.check, named.error).refine(filtered.check, filtered.error)
