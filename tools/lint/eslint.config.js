// ESLint for the app (`pnpm lint`): the recommended
// rules for JavaScript and TypeScript, no type-aware ones (`pnpm check` runs
// tsc).
import js from "@eslint/js"
import globals from "globals"
import tseslint from "typescript-eslint"

export default tseslint.config(
  { ignores: ["**/node_modules/**", ".claude/**", "dist/**", ".void/**", ".wrangler/**", ".cloudflare/**", "coverage/**", ".test-build/**"] },
  js.configs.recommended,
  ...tseslint.configs.recommended,
  {
    // Code runs in Node (configs, tests) and workerd.
    languageOptions: { globals: { ...globals.node, ...globals.serviceworker, ...globals.browser } },
    rules: {
      // Generic code over Hono and Better Auth types needs `any` in places;
      // strict tsc still checks everything around it.
      "@typescript-eslint/no-explicit-any": "off",
      // A leading underscore marks a deliberately unused name, and rest
      // siblings drop keys from an object.
      "@typescript-eslint/no-unused-vars": ["error", { argsIgnorePattern: "^_", varsIgnorePattern: "^_", caughtErrorsIgnorePattern: "^_", ignoreRestSiblings: true }],
    },
  },
  // The chat widget runs in a website's visitors' browsers.
  { files: ["public/**/*.js"], languageOptions: { globals: globals.browser } },
)
