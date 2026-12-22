// Usage: OWNER_DATABASE_URL=… APP_DB_PASSWORD=… AUTH_DB_PASSWORD=… pnpm db:migrate
// Use the direct (unpooled) URL: a transaction-mode pooler can't hold the migrator's session.
import { migrate } from "../../lib/db/migrate.ts";

const { OWNER_DATABASE_URL: url, APP_DB_PASSWORD: app, AUTH_DB_PASSWORD: auth } = process.env;
if (!url || !app || !auth) throw new Error("Set OWNER_DATABASE_URL, APP_DB_PASSWORD and AUTH_DB_PASSWORD");
await migrate(url, { app, auth });
console.log("Migrated");
