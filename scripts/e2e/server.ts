// Starts the production build against a throwaway database, for Playwright. Usage: node --conditions=react-server scripts/e2e/server.ts <port>
import { spawn } from "node:child_process";
import { createAuth } from "../../lib/auth/create.ts";
import { seedDemo } from "../../lib/db/demo.ts";
import { createTestDb } from "../../lib/db/testing.ts";

const port = process.argv[2] ?? "3210";
const secret = "only-for-tests-only-for-tests-only-for-tests";
const db = await createTestDb();
const owner = await db.owner.connect();
await seedDemo(owner, createAuth(db.auth, { baseURL: "http://localhost", secret, signUpOpen: true }), "only-for-tests");
// Enough history in the second channel for a few pages.
await owner.query(`
  WITH channel AS (SELECT id, last_seq FROM conversations WHERE name = 'race-day')
  INSERT INTO messages (conversation_id, seq, author_id, client_msg_id, body, created_at)
    SELECT channel.id, last_seq + n, (SELECT author_id FROM messages WHERE conversation_id = channel.id LIMIT 1),
      uuidv7(), 'Lap ' || n, now() - make_interval(mins => 10 * (121 - n))
    FROM channel, generate_series(1, 120) n`);
await owner.query("UPDATE conversations SET last_seq = last_seq + 120 WHERE name = 'race-day'");
owner.release();

const next = spawn(process.execPath, ["node_modules/next/dist/bin/next", "start", "--port", port], {
  stdio: "inherit",
  env: {
    ...process.env,
    APP_DATABASE_URL: db.urls.app,
    AUTH_DATABASE_URL: db.urls.auth,
    BETTER_AUTH_SECRET: secret,
    BETTER_AUTH_URL: `http://127.0.0.1:${port}`,
    SIGN_UP_OPEN: "true",
  },
});

for (const signal of ["SIGINT", "SIGTERM"] as const) process.on(signal, () => next.kill(signal));
next.on("exit", async (code) => {
  await db.drop();
  process.exit(code ?? 0);
});
