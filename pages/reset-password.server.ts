import { defineHandler, type InferProps } from "void"

export type Props = InferProps<typeof loader>

// Where the link from lib/users.ts lands, through Better Auth's
// /api/auth/reset-password/:token: with `?token=` to set a password, or
// `?error=INVALID_TOKEN` for a used or expired link.
export const loader = defineHandler((c) => ({ token: c.req.query("token") ?? null }))
