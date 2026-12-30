// GET /api/me: the signed-in user, 401 when signed out.
import { defineHandler } from "void"
import { requireAuth } from "void/auth"

export const GET = defineHandler((c) => ({ user: requireAuth(c) }))
