# support

A shared inbox for support mail, like Intercom or Front, as a
[Void](https://void.cloud) app on Cloudflare Workers. Mail to a support
address becomes a conversation; the team answers, assigns, tags, snoozes and
closes it, and writes notes customers never see. The pages are React, in
[Kumo](https://kumo-ui.com), Cloudflare's component library.

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/conversation-dark.webp">
  <img alt="The inbox: the list of conversations, one that is open with a note from a colleague, and who the customer is" src="docs/conversation-light.webp">
</picture>

## Screenshots

All data in them is made up.

**The assistant suggests, a person sends**

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/assistant-dark.webp">
  <img alt="The assistant above the answer box, with a summary and a draft" src="docs/assistant-light.webp">
</picture>

**Rules do the routine work**

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/rules-dark.webp">
  <img alt="The Rules page: three rules with what each one looks at and does" src="docs/rules-light.webp">
</picture>

## Run it

```bash
echo "BETTER_AUTH_SECRET=$(openssl rand -base64 32)" > .env
pnpm install
pnpm db:migrate    # the local database
pnpm dev
pnpm demo          # in a second terminal: made-up mail, nothing is really sent
```

`pnpm demo` writes its settings to `.env` the first time (restart `pnpm dev` then), makes the local owner account (see
`tools/demo/seed.ts`) and prints every mail the app sends: nothing leaves your
machine. `APP_URL` says where the app runs when it isn't the default.

## How mail works

- **In**: Cloudflare Email Routing hands each mail to `email/_default.ts`.
  The app finds the mailbox by the address it was sent to. Mail to an address
  without a mailbox is refused, so the sender hears about it.
- **Which conversation**: the token in our Reply-To address, then the mail it
  answers (`In-Reply-To`, `References`), then a "Re:" with the same subject.
- **Out**: answers go through Cloudflare's email sending, with files up to
  15 MB together. A failed one stays in the conversation with a "try again".
- **Undo**: what a person sends waits ten seconds on the queue
  `outgoing`, and until then its writer can take it back. When it
  fails after that, the conversation is open and unread again. A cron sends what
  the queue lost.
- **Cc and Bcc**: whoever was in To or Cc of the last mail is filled in for an
  answer, and the writer can change that. Someone who writes into a
  conversation unasked, or whose address isn't confirmed, never adds people.
  Only the team sees who was in Bcc.
- **Forwarding**: any mail in a conversation can go on to someone else, with its
  files. Their answer comes back into the same conversation. The customer sees
  neither, and it doesn't count as an answer.
- **Bounces and complaints**: Cloudflare puts them on the queue
  `mail-events`. That address is blocked until someone allows it
  again. Cloudflare keeps a list of its own too: when it still holds mail back,
  the conversation says so, and someone takes the address off that list in the
  Cloudflare dashboard.
- **Is the sender real?** Only Cloudflare's own check counts, the first
  `Authentication-Results` line of the mail. Otherwise the inbox shows a warning.
- HTML mail is shown in a sandboxed frame, with pictures blocked until asked for.

## Signing in

Deployed, Cloudflare Access is the sign-in, and there are no passwords. Only people an owner or admin added in
Settings get in; the first person to sign in is the owner. Locally and in the
tests it is email and password: `CF_ACCESS_TEAM_DOMAIN` and `CF_ACCESS_AUD`
are not set there.

## The chat widget

Add a website to a mailbox on the Mailboxes page, and put the script tag it
shows in the website's pages. A visitor leaves an email address and a message:
a conversation in the inbox. The answer shows in the widget and goes out by
mail.

- Only the websites on the mailbox's list get an answer, and each IP address
  may ask only so often (`routes/api/widget/_middleware.ts`).
- The visitor's browser keeps a token that opens that one conversation, until
  30 days after its last message. The database only has its hash.
- Nobody checks the address a visitor types. So a chat never shows or joins
  older conversations of that address, and the inbox says so next to it. Once
  the address's owner answers by mail, the conversation goes on by mail only:
  the widget shows nothing from then on.
- A website with a Content-Security-Policy allows this app's address in
  `script-src` and `connect-src`. `data-lang` on the tag sets the language, and
  the CSS variable `--support-chat-color` the colour.

## Working together

Everyone with a role sees every mailbox. A conversation shows who else is
writing an answer. An answer is held back when a newer mail came in, or a
colleague answered, while it was being typed. An unsent answer is kept in the
browser tab.

Type "@" in a note to name a colleague. The bell shows each person what is for
them: a note that names them, a conversation someone or a rule gave them, and
an answer in a conversation of theirs. Opening the conversation makes it read.
What stays unread for ten minutes comes as one mail, unless they turn that off
behind the bell. The mail says who did what, with a link, and nothing a
customer wrote. Its links start with `APP_URL`.

Tick conversations in the list to close, assign, tag or mark them in one go.
Spam is a place of its own: rules leave it alone, nobody hears of it, and it
isn't in "All" or the reports. Mail from a blocked sender goes there. "Not
spam", or writing to them, lifts the block. Two conversations of one customer
in one mailbox can be merged; chats from the website can't, since the visitor
would read the rest.

A saved reply can hold `{first name}`, `{name}` and `{my name}` (in Dutch
`{voornaam}`, `{naam}`, `{mijn naam}`). They are filled in when it is used, also
by a rule, where "my name" is the mailbox's. Press "?" for the keyboard
shortcuts.

## Views

Owners and admins split the inbox up on the Views page: by tag, mailbox or who
it is assigned to, or only mail that has waited a number of hours for an answer
(24 is there from the start). A team gets its own list this way: a rule puts the
team's tag on new mail, and the team's view shows that tag. Everyone chooses a
view on top of the list; the inbox itself always has everything.

## Companies

Everyone who mails from a company's domain is put with that company, as in
Intercom but simpler: a person has one company. The first mail from a new
domain makes it; public mail (Gmail, Outlook, `lib/sender-domain.ts`), our own
domains, blocked senders and no-reply addresses don't. The Companies page has
the list, and a company its people and their conversations. It is also in a
conversation's side panel, in the inbox search, and "Show in inbox" shows only
its mail. Add someone who writes from Gmail by hand, or a second domain: a
company that has that domain already is merged.

What we know of a company comes from three places, and a stronger one wins:

1. **A colleague** who edits it. That stays, until they empty the field.
2. **An import**: a CSV with a name and an email or website. Or an AI client that has both the
   other system and this inbox (`save_companies`, below). Both are for owners
   and admins, and can be done again at any time: only what changed is written.
   A domain that several customers share, such as their web agency's, is skipped.
3. **Its website** (`lib/company-info.ts`): Claude reads the front page and the
   contact page for the name, what they do, industry, phone and place. By itself once
   we have mailed them, again every 90 days, at most five every 15 minutes
   (`crons/companies.ts`), and with "Refresh from website". Only that public
   text goes to Claude, no mail or names. `COMPANY_INFO` turns it on; off, or
   while the AI Gateway doesn't work, the site's own labels (Open Graph,
   schema.org) are used.

A deleted company doesn't come back with the next mail. Removing a customer's
data also removes their company when nobody else is in it.

## Rules

Owners and admins make them on the Rules page: when a conversation starts, a
customer answers, or a customer waits too long, and it fits the conditions, the
inbox assigns, tags, adds a note, answers with a saved reply or closes. Rules
run from top to bottom. An automatic answer goes only to a confirmed sender,
never to another machine or a chat visitor, and at most once a day per person.
The Reports page doesn't count it as an answer.

## Removing a customer's data

Owners and admins can remove everything of an email address, from a
conversation's side panel or in Settings: the customer's conversations with
their files and notes, and in other conversations the mail from and to them and
their address in Cc and Bcc. It can't be undone. What stays:

- A line with who did it, when and how many messages, and a SHA-256 of the
  address, so a next import doesn't bring the old mail back.
- An address in the text of someone else's mail. The dialog counts those.
- Cloudflare's own backups of the database (D1 Time Travel, up to 30 days), and
  what an old support tool still has. A restore of the
  database brings the data back: remove it again then.

## The assistant

The wand next to the answer box reads the conversation, looks in the saved
replies and in this customer's earlier conversations, and suggests an answer,
tags and a colleague. It sends and changes nothing: a person does. When the
sender isn't confirmed, it doesn't get the earlier conversations.

It is off until `ASSISTANT` is `on` (`env.ts`). `ABOUT` tells it who you are. Then customers'
mail goes to Claude Opus 5.6 (Anthropic), through Cloudflare's AI Gateway and
paid through Cloudflare, so there is no key. Anthropic keeps it for up to 30
days.

## MCP

An AI client such as Claude Code can work in the inbox, as the person who
connects it and with their role:

```bash
claude mcp add --transport http --scope user support https://support.mikepage.nl/mcp
```

Then run `/mcp` in `claude`, pick `support` and sign in.

- **Signing in:** Cloudflare Access does it (Managed OAuth) and keeps the
  tokens. The app has no OAuth server and stores no client tokens; `/mcp` takes
  Access's token as the session. Without Access, as in local dev, `/mcp`
  answers 401. Until Managed OAuth is on for the Access application, no client gets in.
- **Tools** (`lib/mcp.ts`): find and read conversations, companies, saved replies and the
  report; copy customers from another system into the companies (owners and
  admins); add a note, tag, assign, snooze, close and reopen. Viewers only read.
- **Not there on purpose:** sending mail, deleting, blocking and settings. A
  mail is written by a stranger and may try to give the AI orders. The AI
  leaves a draft as a note, and a person sends it.
- What a client reads goes to the AI service behind it: customers' names,
  addresses and mail. Connect only one you trust with that.

## Import from Intercom, Front or Zendesk

Set a read-only token on the Worker (`env.ts`), and start it on the Import
page. It copies conversations, notes and attachments,
sends nothing to customers and changes nothing in the other tool. Run it
again and only what is new is added. Conversations with someone who has no
email address are skipped and counted.

## What's in it

| Path | What |
|---|---|
| `lib/mail/` | Reading, threading and sending mail, bounces, what Cloudflare says of the sender |
| `email/_default.ts`, `queues/mail-events.ts` | Where received mail comes in, and bounces and complaints |
| `lib/erase.ts`, `routes/api/erase` | Removing a customer's data |
| `lib/mail/undo.ts`, `queues/outgoing.ts`, `crons/outgoing.ts` | Mail that waits a few seconds, and taking it back |
| `lib/views.ts` | Shared views (the filter itself is in `lib/conversations.ts`) |
| `lib/signature.ts` | A mailbox's signature, in HTML and as text |
| `lib/rules.ts`, `crons/rules.ts` | Rules: what they look at and what they do |
| `lib/notifications.ts`, `lib/mentions.ts`, `crons/notifications.ts` | The bell, "@" in a note, and the mail about what stays unread |
| `lib/assistant.ts` | The assistant: what it may look up, and what it suggests |
| `lib/import/`, `queues/imports.ts` | The three imports, one page of conversations per queue message |
| `lib/conversations.ts`, `lib/inbox.ts` | The list, a conversation, tags, notes, who is writing |
| `lib/triage.ts`, `routes/api/conversations.ts` | Blocking a sender, merging, and one change to many conversations |
| `lib/reports.ts` | The totals on the Reports page, and what counts as an answer |
| `public/widget.js`, `lib/widget.ts`, `routes/api/widget/` | The chat widget: the script, a visitor's conversation, and the gate in front of it |
| `lib/mcp.ts`, `lib/mcp/`, `routes/mcp.ts` | The MCP server and its tools |
| `lib/uploads.ts` | Files for an answer that is still being written |
| `lib/access.ts`, `lib/roles.ts` | What owner, admin, member and viewer may do |
| `auth.ts`, `lib/users.ts`, `lib/cloudflare-access.ts` | Signing in, and who gets in |
| `pages/`, `src/` | The pages, in React and Kumo; the strings in `src/messages.ts` |
| `routes/api/` | The assistant, attachments, uploads |
| `test/` | Everything on the built Worker, with fakes for the outside services |

## License note

The threading and bounce code comes from
[EmailFlare](https://www.emailflare.dev/), under the Elastic License 2.0
(`lib/mail/LICENSE.emailflare`). We may use it ourselves; we may not offer it
to others as a hosted service. Keep the notices.

## Deploy

`void.config.ts` describes the Worker. The first time, sign in with
`cf auth login --profile personal` and set `BETTER_AUTH_SECRET`,
`CF_ACCESS_TEAM_DOMAIN` and `CF_ACCESS_AUD` (`env.ts`). Put Cloudflare Access in
front of the domain before anyone uses it, with only `/widget.js` and
`/api/widget` open if a website uses the chat. Then:

```bash
pnpm run deploy
```

For mail: turn on Email Routing and Email Sending for the domain, send the
support addresses to this Worker, and put the sending events on the queue
`mail-events`.
