import tailwindcss from "@tailwindcss/vite"
import { voidReact } from "@void/react/plugin"
import { defineConfig } from "vite"
import { voidPlugin } from "void"

// Void builds and serves the Worker; @void/react renders pages/ on the server
// and hydrates them. The Worker itself is described in void.config.ts.
export default defineConfig({
  plugins: [voidPlugin(), voidReact(), tailwindcss()],
  server: { port: 8787 },
  build: { target: "es2022", minify: true },
})
