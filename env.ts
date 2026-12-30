// Server values, set with `pnpm void secret put <NAME>`; locally from .env.
import { defineEnv, string, url } from "void/env"

export default defineEnv({
  /** What the assistant hears about the team it helps (lib/assistant.ts), such as "We make booking software for campsites.". */
  ABOUT: string().default(""),
  // Generate with: openssl rand -base64 32
  BETTER_AUTH_SECRET: string(),
  /**
   * Sign-in through Cloudflare Access (lib/cloudflare-access.ts): the team's
   * full host (`your-team.cloudflareaccess.com`) and the Access application's
   * Audience (AUD) tag. With them set, Access's token is the sign-in and
   * passwords are off; unset (local dev, tests), email and password. One
   * without the other refuses everyone.
   */
  CF_ACCESS_TEAM_DOMAIN: string().optional(),
  CF_ACCESS_AUD: string().optional(),
  /** Takes mail instead of the SEND_EMAIL binding, for the tests and `pnpm demo`. */
  MAIL_API_URL: url().optional(),
  /** "on" lets the assistant read conversations (lib/assistant.ts). They go to Claude, through Cloudflare's AI Gateway. */
  ASSISTANT: string().default("off"),
  /** "on": Claude reads the public website of companies we write to, for what they do (lib/company-info.ts). No mail goes there. */
  COMPANY_INFO: string().default("off"),
  /** A stand-in for the model, for the tests and `pnpm demo`. */
  AI_API_URL: url().optional(),
  /** Where this app runs, for the links in mail to colleagues (lib/notifications.ts). */
  APP_URL: url().default("https://support.mikepage.nl"),
  /** The sender of mail to colleagues: the one that sets a password (lib/users.ts), and notifications. */
  MAIL_FROM: string().default("support@mikepage.nl"),
  // Importing from another tool (lib/import): read-only tokens, set only for
  // the time of the import. A tool without one can't be chosen.
  INTERCOM_ACCESS_TOKEN: string().optional(),
  /** https://api.eu.intercom.io for a workspace in the EU. */
  INTERCOM_API_URL: url().default("https://api.intercom.io"),
  FRONT_API_TOKEN: string().optional(),
  FRONT_API_URL: url().default("https://api2.frontapp.com"),
  /** https://<subdomain>.zendesk.com, with an admin's address and API token. */
  ZENDESK_URL: url().optional(),
  ZENDESK_EMAIL: string().optional(),
  ZENDESK_API_TOKEN: string().optional(),
})
