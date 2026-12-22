// Prepares the database every Vercel preview shares: its own Neon branch with made-up data, nothing from production.
// Safe to repeat: it creates what's missing, then applies new migrations and seeds.
// Usage: NEON_API_KEY=… NEON_PROJECT_ID=… APP_DB_PASSWORD=… AUTH_DB_PASSWORD=… DEMO_PASSWORD=… pnpm db:preview <file>
// The two addresses the previews need are written to <file>, which only you can read.
import { writeFileSync } from "node:fs";
import pg from "pg";
import { createAuth } from "../../lib/auth/create.ts";
import { connect } from "../../lib/db/client.ts";
import { seedDemo } from "../../lib/db/demo.ts";
import { migrate } from "../../lib/db/migrate.ts";

const BRANCH = "preview";
const DATABASE = "preview";
const OWNER = "neondb_owner";

const { NEON_API_KEY: key, NEON_PROJECT_ID: project, DEMO_PASSWORD: demo } = process.env;
const { APP_DB_PASSWORD: app, AUTH_DB_PASSWORD: authPassword } = process.env;
const file = process.argv[2];
if (!key || !project || !demo || !app || !authPassword || !file) throw new Error("See the usage at the top");

type Branch = { id: string; name: string; default: boolean; init_source?: string };

async function neon<T>(path: string, body?: unknown): Promise<T> {
  const response = await fetch(`https://console.neon.tech/api/v2/projects/${project}${path}`, {
    method: body ? "POST" : "GET",
    headers: { authorization: `Bearer ${key}`, "content-type": "application/json" },
    body: body ? JSON.stringify(body) : undefined,
  });
  if (!response.ok) throw new Error(`Neon ${path.split("?")[0]}: ${response.status} ${await response.text()}`);
  return response.json() as Promise<T>;
}

async function findOrCreateBranch(): Promise<Branch> {
  const { branches } = await neon<{ branches: Branch[] }>("/branches");
  const existing = branches.find(({ name }) => name === BRANCH);
  if (existing) return existing;
  const { branch } = await neon<{ branch: Branch }>("/branches", {
    // An ordinary branch would hand production's rows to every preview.
    branch: { name: BRANCH, parent_id: branches.find((branch) => branch.default)!.id, init_source: "schema-only" },
    endpoints: [{ type: "read_write" }],
  });
  return branch;
}

const branch = await findOrCreateBranch();
// Neon asks for "schema-only" and reports it back as "parent-schema".
if (branch.default || branch.init_source !== "parent-schema") throw new Error(`"${BRANCH}" may hold production data`);

const address = async (database: string, pooled: boolean) => {
  const query = new URLSearchParams({
    branch_id: branch.id,
    database_name: database,
    role_name: OWNER,
    pooled: String(pooled),
  });
  return (await neon<{ uri: string }>(`/connection_uri?${query}`)).uri;
};

// A database of its own, so the migrations start from nothing whatever Neon copied into the branch.
const admin = new pg.Client({ connectionString: await address("neondb", false) });
await admin.connect();
const { rowCount } = await admin.query("SELECT FROM pg_database WHERE datname = $1", [DATABASE]);
if (!rowCount) await admin.query(`CREATE DATABASE ${DATABASE}`);
await admin.end();

const ownerUrl = new URL(await address("neondb", false));
ownerUrl.pathname = DATABASE;
await migrate(ownerUrl.href, { app, auth: authPassword });

const pooled = new URL(await address("neondb", true));
pooled.pathname = DATABASE;
const as = (username: string, password: string) => Object.assign(new URL(pooled), { username, password }).href;
const urls = { APP_DATABASE_URL: as("usuals_app", app), AUTH_DATABASE_URL: as("usuals_auth", authPassword) };

const owner = new pg.Client({ connectionString: ownerUrl.href });
await owner.connect();
const { db, close } = connect(urls.AUTH_DATABASE_URL);
// The secret only signs cookies, and none leave this script.
const auth = createAuth(db, { baseURL: "http://localhost", secret: crypto.randomUUID().repeat(2), signUpOpen: true });
await seedDemo(owner, auth, demo);
await Promise.all([owner.end(), close()]);

writeFileSync(file, JSON.stringify(urls), { mode: 0o600 });
console.log(`Preview database ready on Neon branch ${branch.id}`);
