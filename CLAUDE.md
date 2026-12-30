# support

A Void app. Void owns routing, auth, D1 and the build; the app is plain
files. Roles (`lib/roles.ts`) and translations (`lib/i18n.ts`) are the app's
own code.

**Always use the Cloudflare CLI (`cf`) with the `personal` profile**: deploys,
secrets, D1, queues. Never `wrangler deploy` or `void deploy`. The Worker is
`void.config.ts`.

**Check before pushing:** `pnpm lint`, `pnpm check` and `pnpm test`.

**House rules:**

- Never show ids or UUIDs in a page: show names, link by id.
- Every page string is a key in `src/messages.ts`, in English and Dutch. The
  test fails while a translation is missing.
- Kumo first: a `@cloudflare/kumo` component, through `src/components/kit.tsx`
  where that has one. Else Tailwind with Kumo's semantic colours
  (`bg-kumo-base`, `text-kumo-subtle`), never raw colours or `dark:`. Icons come
  from `@phosphor-icons/react`.
- Pages change data with `useActions` (`src/actions.ts`): one action after
  another, with the last error to show.
- An error the user sees has a code (`lib/errors.ts`) with a text under
  `error.<CODE>` in `src/messages.ts`; pages show it through `src/failure.ts`.
- Mail from outside is untrusted: HTML only in `MailBody.tsx`'s sandboxed
  frame, attachments only as downloads, and a sender is real only when
  `isAuthentic` (`lib/mail/cloudflare.ts`) says so.
- `lib/mail` has files from EmailFlare (Elastic License 2.0): keep their notices.
- Every loader, action and route checks the role first
  (`access.requireRole`); the user id comes from it, never from input.
- No MCP tool (`lib/mcp.ts`) sends mail, deletes, blocks or changes settings:
  the mail an AI client reads may try to make it do so.
- The one exception to the role check is the chat widget: `routes/api/widget/`
  is for strangers. Its `_middleware.ts` checks the website and the limits, the
  visitor's token opens one conversation, and the address they typed proves
  nothing (`lib/widget.ts`). Put no other public route there.
- Scheduled work is a file in `crons/` (`defineScheduled` from `void`)
  with its schedule in `export const cron`.
- Import Drizzle through `void/db` and `void/schema-d1`, not `drizzle-orm`.
- After changing `db/schema.ts`: `pnpm db:generate`, then commit the migration.
- A resource's queries live in `lib/` (see `lib/mailboxes.ts`), shared by its
  API route and its pages.
