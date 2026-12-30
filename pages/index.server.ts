import { defineHandler } from "void"

// The middleware sends anonymous visitors to /sign-in; members start at the inbox.
export const loader = defineHandler((c) => c.redirect("/inbox"))
