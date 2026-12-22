import { drizzle } from "drizzle-orm/node-postgres";
import { migrate as applyMigrations } from "drizzle-orm/node-postgres/migrator";
import pg from "pg";

/** Applies the migrations as the owner, then lets the app roles in with the given passwords. */
export async function migrate(
  ownerUrl: string,
  passwords: { app: string; auth: string },
  migrationsFolder = new URL("../../drizzle", import.meta.url).pathname,
): Promise<void> {
  const client = new pg.Client({ connectionString: ownerUrl });
  await client.connect();
  try {
    await applyMigrations(drizzle(client), { migrationsFolder });
    for (const role of ["app", "auth"] as const) {
      await client.query(`ALTER ROLE usuals_${role} LOGIN PASSWORD ${client.escapeLiteral(passwords[role])}`);
    }
  } finally {
    await client.end();
  }
}
