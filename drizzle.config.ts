import { defineConfig } from "drizzle-kit";

/** Only used to generate migrations. `scripts/db/migrate.ts` applies them. */
export default defineConfig({
  dialect: "postgresql",
  schema: ["./lib/db/schema.ts", "./lib/auth/schema.ts"],
  out: "./drizzle",
});
