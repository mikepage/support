// Viewers read but don't write: any non-GET request from a user whose roles
// are all read-only is a 403 with code VIEWER_READ_ONLY, before the route
// runs. Better Auth's /api/auth/ passes (signing out); add paths that are
// the user's own business to `except`.
import { defineMiddleware } from "void"
import { access } from "../lib/access.ts"

export default defineMiddleware(access.refuseViewerWrites())
