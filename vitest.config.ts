import { defineConfig } from "vitest/config"

// The tests drive the built Worker through Void's createTestApp() (see
// test/api.test.ts); `pnpm test` builds first. @cloudflare/vitest-plugin can't
// load next to voidPlugin() ("exports is not defined" at startup).
export default defineConfig({ test: { include: ["test/**/*.test.ts"], testTimeout: 30_000, hookTimeout: 60_000 } })
