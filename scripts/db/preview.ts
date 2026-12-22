// Prepares the database that previews are copied from: its own Neon branch with made-up data, nothing from production.
// Safe to repeat: it creates what's missing, then applies new migrations and seeds. CI runs it after each merge.
// Usage: NEON_API_KEY=… NEON_PROJECT_ID=… APP_DB_PASSWORD=… AUTH_DB_PASSWORD=… DEMO_PASSWORD=… pnpm db:preview
import pg from "pg";
import { createAuth } from "../../lib/auth/create.ts";
import { connect } from "../../lib/db/client.ts";
import { seedDemo } from "../../lib/db/demo.ts";
import { migrate } from "../../lib/db/migrate.ts";
import { addresses, createBranch, listBranches } from "./neon.ts";

const { APP_DB_PASSWORD: app, AUTH_DB_PASSWORD: auth, DEMO_PASSWORD: demo } = process.env;
if (!app || !auth || !demo) throw new Error("See the usage at the top");

const branches = await listBranches();
const branch =
  branches.find(({ name }) => name === "preview") ??
  // An ordinary branch would hand production's rows to every preview.
  (await createBranch("preview", branches.find((branch) => branch.default)!.id, { schemaOnly: true }));
// Neon asks for "schema-only" and reports it back as "parent-schema".
if (branch.default || branch.init_source !== "parent-schema") throw new Error("This may hold production data");

const urls = await addresses(branch, { app, auth });
// A database of its own, so the migrations start from nothing whatever Neon copied into the branch.
const admin = new pg.Client({ connectionString: urls.admin });
await admin.connect();
const { rowCount } = await admin.query("SELECT FROM pg_database WHERE datname = $1", [urls.database]);
if (!rowCount) await admin.query(`CREATE DATABASE ${urls.database}`);
await admin.end();

await migrate(urls.owner, { app, auth });

const owner = new pg.Client({ connectionString: urls.owner });
await owner.connect();
const { db, close } = connect(urls.auth);
// The secret only signs cookies, and none leave this script.
const secret = crypto.randomUUID().repeat(2);
await seedDemo(owner, createAuth(db, { baseURL: "http://localhost", secret, signUpOpen: true }), demo);
await Promise.all([owner.end(), close()]);
console.log(`Preview database ready on Neon branch ${branch.id}`);
