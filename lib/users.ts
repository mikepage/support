// Who gets in. One app, one set of users, each with a role on `user.role`
// (Better Auth's admin plugin, roles from lib/access.ts):
//
// Sign-up is open until there is a user: the first one is the owner. After
// that it is closed, and an owner or admin adds people in Settings: a
// set-password link goes out (sendPasswordLink).
import { APIError, createAuthMiddleware, isAPIError } from "better-auth/api"
import { db, sql } from "void/db"
import { env } from "void/env"
import { accessError } from "./errors.ts"
import { textToHtml } from "./mail/format.ts"
import { sendMail } from "./mail/cloudflare.ts"

/** Whether nobody has an account yet, so sign-up makes the owner. */
export const signUpOpen = async () => !(await db.get<{ id: string } | undefined>(sql`SELECT id FROM user LIMIT 1`))

/** Better Auth's `hooks.before`: sign-up answers 403 SIGN_UP_CLOSED once there is a user. */
export const closeSignUp = createAuthMiddleware(async (ctx) => {
  if (ctx.path === "/sign-up/email" && !(await signUpOpen())) {
    throw APIError.from("FORBIDDEN", { code: "SIGN_UP_CLOSED", message: "Sign-up is closed. Ask an owner or admin to add you." })
  }
})

/**
 * Better Auth's `databaseHooks.user.create.before`: the first user is the
 * owner. After that only an owner or admin's "add user" creates one, not a
 * path we don't know.
 */
export const firstUserIsOwner = async <U extends object>(user: U, ctx: { path?: string } | null): Promise<{ data: U & { role: string } } | undefined> => {
  if (await signUpOpen()) return { data: { ...user, role: "owner" } }
  if (ctx?.path !== "/admin/create-user") throw APIError.from("FORBIDDEN", { code: "NOT_INVITED", message: "You don't have an account. Ask an owner or admin to add you." })
  return undefined
}

/** The mail with the link that sets (or resets) a password: Better Auth's `sendResetPassword`. */
export const sendPasswordLink = async (data: { user: { email: string; name: string }; url: string }) => {
  const text = [`Hi ${data.user.name},`, "", "Set your password for the support inbox with this link. It works once, for an hour:", "", data.url].join("\n")
  const sent = await sendMail({ from: { email: env.MAIL_FROM, name: "Support inbox" }, to: data.user.email, subject: "Set your password for the support inbox", text, html: textToHtml(text) })
  if (sent.status !== "sent") throw new Error(`Couldn't send the password mail. ${sent.error ?? ""}`)
}

/** For `.catch()` on a Better Auth call in an action: its refusal as an error the page can show. */
export const refused = (err: unknown): never => {
  if (isAPIError(err) && err.statusCode < 500) throw accessError(err.statusCode, err.body?.message ?? err.message, err.body?.code ?? `HTTP_${err.statusCode}`)
  throw err
}
