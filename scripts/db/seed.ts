// Adds the sample club and two demo accounts. Safe to repeat.
// Usage: OWNER_DATABASE_URL=… AUTH_DATABASE_URL=… DEMO_PASSWORD=… pnpm db:seed
import pg from "pg";
import { createAuth } from "../../lib/auth/create.ts";
import { connect } from "../../lib/db/client.ts";
import { DEMO_ACCOUNTS, seedDemo } from "../../lib/db/demo.ts";

const { OWNER_DATABASE_URL: ownerUrl, AUTH_DATABASE_URL: authUrl, DEMO_PASSWORD: password } = process.env;
if (!ownerUrl || !authUrl || !password) throw new Error("Set OWNER_DATABASE_URL, AUTH_DATABASE_URL and DEMO_PASSWORD");

const owner = new pg.Client({ connectionString: ownerUrl });
await owner.connect();
const { db, close } = connect(authUrl);
// The secret only signs cookies, and none leave this script.
const auth = createAuth(db, { baseURL: "http://localhost", secret: crypto.randomUUID().repeat(2), signUpOpen: true });
await seedDemo(owner, auth, password);
await Promise.all([owner.end(), close()]);
console.log(`Seeded. Sign in as ${DEMO_ACCOUNTS.map(({ email }) => email).join(" or ")}`);
