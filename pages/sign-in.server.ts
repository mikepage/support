import { defineHandler, type InferProps } from "void"
import { safeNext } from "../lib/pages.ts"
import { signUpOpen } from "../lib/users.ts"

export type Props = InferProps<typeof loader>

// Signed-in visitors are redirected by middleware/01.session.ts. The link to
// sign up shows only while nobody has an account (lib/users.ts).
export const loader = defineHandler(async (c) => ({ next: safeNext(c.req.query("next")), signUp: await signUpOpen() }))
