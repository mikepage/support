import { defineHandler, type InferProps } from "void"
import { seeOther, safeNext } from "../lib/pages.ts"
import { signUpOpen } from "../lib/users.ts"

export type Props = InferProps<typeof loader>

// Sign-up makes the first user, the owner (lib/users.ts); after that it is
// closed and this page sends visitors to sign in. Signed-in visitors are
// redirected by middleware/01.session.ts.
export const loader = defineHandler(async (c) => {
  if (!(await signUpOpen())) return seeOther("/sign-in")
  return { next: safeNext(c.req.query("next")) }
})
