// Starts the production build against a throwaway database, for Playwright. Usage: node scripts/e2e/server.ts <port>
import { spawn } from "node:child_process";
import { createTestDb } from "../../lib/db/testing.ts";

const port = process.argv[2] ?? "3210";
const db = await createTestDb();

const next = spawn(process.execPath, ["node_modules/next/dist/bin/next", "start", "--port", port], {
  stdio: "inherit",
  env: {
    ...process.env,
    APP_DATABASE_URL: db.urls.app,
    AUTH_DATABASE_URL: db.urls.auth,
    BETTER_AUTH_SECRET: "only-for-tests-only-for-tests-only-for-tests",
    BETTER_AUTH_URL: `http://127.0.0.1:${port}`,
    SIGN_UP_OPEN: "true",
  },
});

for (const signal of ["SIGINT", "SIGTERM"] as const) process.on(signal, () => next.kill(signal));
next.on("exit", async (code) => {
  await db.drop();
  process.exit(code ?? 0);
});
