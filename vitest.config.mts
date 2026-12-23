import { configDefaults, defineConfig } from "vitest/config";

const alias = { "@": import.meta.dirname };

/** `unit` needs nothing running. `db` needs Postgres and the storage: `pnpm db:up`. `live` needs that and Ably. */
export default defineConfig({
  test: {
    projects: [
      {
        resolve: { alias },
        test: {
          name: "unit",
          include: ["{app,lib,scripts}/**/*.test.{ts,tsx,mjs}"],
          exclude: [...configDefaults.exclude, "**/*.{db,live}.test.ts"],
        },
      },
      { resolve: { alias }, test: { name: "db", include: ["lib/**/*.db.test.ts"], hookTimeout: 30_000 } },
      {
        resolve: { alias },
        test: { name: "live", include: ["lib/**/*.live.test.ts"], hookTimeout: 30_000, testTimeout: 20_000 },
      },
    ],
  },
});
