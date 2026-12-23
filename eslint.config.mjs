import { defineConfig, globalIgnores } from "eslint/config";
import nextVitals from "eslint-config-next/core-web-vitals";
import nextTs from "eslint-config-next/typescript";

const eslintConfig = defineConfig([
  ...nextVitals,
  ...nextTs,
  {
    // Every query must run as a user, so only lib/db itself may open a connection (ADR 0008).
    // lib/auth opens its own, under a role that can't reach the app's tables.
    files: ["app/**", "lib/**"],
    ignores: ["lib/db/**", "lib/auth/**"],
    rules: {
      "@typescript-eslint/no-restricted-imports": [
        "error",
        {
          patterns: [
            {
              group: ["**/db/client*", "@neondatabase/*", "pg"],
              message: "Use withUser from @/lib/db.",
              allowTypeImports: true,
            },
          ],
        },
      ],
    },
  },
  {
    // Whoever connects to Ably is counted and paid for, so tests go through the few users of lib/realtime/testing.ts.
    files: ["**/*.{ts,tsx,mjs}"],
    ignores: [
      "lib/realtime/server/ably.ts",
      "lib/source/member/live.ts",
      "lib/realtime/server/ably.live.test.ts",
      "lib/source/member/live.live.test.ts",
    ],
    rules: {
      "no-restricted-imports": [
        "error",
        {
          patterns: [
            { group: ["@ably/*", "ably"], message: "See TEST_USERS in lib/realtime/testing.ts." },
            {
              // Its parts take another network for tests. Only the index puts them together with the real one.
              group: ["**/previews/*", "!**/previews/index*"],
              message: "Use fetchPreview from @/lib/previews.",
            },
          ],
        },
      ],
    },
  },
  // Override default ignores of eslint-config-next.
  globalIgnores([
    // Default ignores of eslint-config-next:
    ".next/**",
    "out/**",
    "build/**",
    "next-env.d.ts",
    "spike/**",
    "playwright-report/**",
    "test-results/**",
  ]),
]);

export default eslintConfig;
