import { configDefaults, defineConfig } from "vitest/config";

const alias = { "@": import.meta.dirname };

/** `unit` needs nothing running. `db` needs Postgres: `pnpm db:up`. */
export default defineConfig({
  test: {
    projects: [
      {
        resolve: { alias },
        test: {
          name: "unit",
          include: ["{app,lib,scripts}/**/*.test.{ts,tsx,mjs}"],
          exclude: [...configDefaults.exclude, "**/*.db.test.ts"],
        },
      },
      { resolve: { alias }, test: { name: "db", include: ["lib/**/*.db.test.ts"], hookTimeout: 30_000 } },
    ],
  },
});
