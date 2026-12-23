// Starts the production build against a throwaway database, for Playwright. Usage: node --conditions=react-server scripts/e2e/server.ts <port>
import { spawn } from "node:child_process";
import { createServer } from "node:http";
import { createAuth } from "../../lib/auth/create.ts";
import { catchMail } from "../../lib/auth/mail-catcher.ts";
import { seedDemo } from "../../lib/db/demo.ts";
import { createTestDb } from "../../lib/db/testing.ts";
import { issueToken } from "../../lib/realtime/server/token.ts";
import { createTestStorage } from "../../lib/storage/testing.ts";
import { TEST_USERS } from "../../lib/realtime/testing.ts";

const port = process.argv[2] ?? "3210";
const secret = "only-for-tests-only-for-tests-only-for-tests";
const db = await createTestDb();
const storage = await createTestStorage();
const owner = await db.owner.connect();
// The same ids in every run, and live access for `TEST_USERS` only (it says why). The first three are the demo accounts,
// and "Live" is the only new account that connects. A retry of its test starts it over. For anyone else the app fails to
// make a token before it asks Ably, so a test that forgets to stay offline can't add a user.
await owner.query(`
  CREATE SEQUENCE auth.test_user;
  GRANT USAGE ON SEQUENCE auth.test_user TO usuals_auth;
  CREATE FUNCTION auth.number_user() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER AS $$
    BEGIN
      IF NEW.name = 'Live' THEN
        NEW.id := 'test-live';
        DELETE FROM auth."user" WHERE id = NEW.id;
        DELETE FROM public.profiles WHERE id = NEW.id;
      ELSE
        NEW.id := 'test-' || nextval('auth.test_user');
      END IF;
      RETURN NEW;
    END $$;
  CREATE TRIGGER number_user BEFORE INSERT ON auth."user" FOR EACH ROW EXECUTE FUNCTION auth.number_user();
  ALTER FUNCTION access.lock_live_scope(text) RENAME TO lock_live_scope_of_anyone;
  CREATE FUNCTION access.lock_live_scope(session_id text)
    RETURNS TABLE (ms_left bigint, club_ids text[], conversation_ids text[])
    LANGUAGE plpgsql SECURITY DEFINER AS $$
    BEGIN
      IF access.me() <> ALL ('{${TEST_USERS.join()}}') THEN
        RAISE EXCEPTION '% is not in TEST_USERS, and Ably would count it as a new user', access.me();
      END IF;
      RETURN QUERY SELECT * FROM access.lock_live_scope_of_anyone(session_id);
    END $$`);
// The app may come to use another function than the one above. So try it, before anything can reach Ably.
await owner.query(`
  ALTER TABLE auth."user" DISABLE TRIGGER USER;
  ALTER TABLE auth.session DISABLE TRIGGER USER;
  INSERT INTO auth."user" (id, name, email) VALUES ('stranger', 'Stranger', 'stranger@usuals.example');
  INSERT INTO auth.session (id, token, user_id, expires_at)
    VALUES ('stranger', 'stranger', 'stranger', now() + interval '1 day')`);
const refusal = await issueToken(db.app, { id: "stranger", userId: "stranger" }, async () => "token").then(
  (token) => `nothing, but gave ${token}`,
  (error: { cause?: unknown }) => String(error.cause ?? error),
);
if (!refusal.includes("TEST_USERS")) throw new Error(`A stranger could reach Ably. The guard said: ${refusal}`);
await owner.query(`
  DELETE FROM auth."user" WHERE id = 'stranger';
  ALTER TABLE auth.session ENABLE TRIGGER USER;
  ALTER TABLE auth."user" ENABLE TRIGGER USER`);
await seedDemo(owner, createAuth(db.auth, { baseURL: "http://localhost", secret, signUpOpen: true }), "only-for-tests");
// A long channel of its own, so no other test writes to it. Avery has read nothing and Billie half of it.
await owner.query(`
  WITH channel AS (
    INSERT INTO conversations (club_id, kind, name, topic, last_seq)
      SELECT id, 'public', 'lap-log', 'Every lap, counted', 240 FROM clubs RETURNING id, club_id
  ), runner AS (SELECT profile_id FROM club_members m JOIN channel USING (club_id) ORDER BY m.joined_at LIMIT 1)
  INSERT INTO messages (conversation_id, seq, author_id, client_msg_id, body, created_at)
    SELECT channel.id, n, runner.profile_id, uuidv7(), 'Lap ' || n, now() - make_interval(mins => 10 * (241 - n))
    FROM channel, runner, generate_series(1, 240) n`);
await owner.query(`
  INSERT INTO conversation_members (conversation_id, profile_id)
    SELECT c.id, m.profile_id FROM conversations c JOIN club_members m USING (club_id) WHERE c.name = 'lap-log'`);
await owner.query(`
  UPDATE conversation_members m SET last_read_seq = CASE u.email WHEN 'avery@usuals.example' THEN 0 ELSE 120 END
    FROM auth."user" u, conversations c
    WHERE u.id = m.profile_id AND c.id = m.conversation_id AND c.name = 'lap-log'
      AND u.email IN ('avery@usuals.example', 'billie@usuals.example')`);
// A second club for two of the accounts, with a channel only Avery is in.
await owner.query(`
  WITH club AS (
    INSERT INTO clubs (name, crest, color_pair, created_at) VALUES ('Second Shift', 'film', 'petrol', now() + interval '1 hour') RETURNING id
  ), people AS (
    INSERT INTO club_members (club_id, profile_id, role)
      SELECT club.id, u.id, CASE u.email WHEN 'avery@usuals.example' THEN 'owner' ELSE 'member' END::club_role FROM club, auth."user" u WHERE u.email IN ('avery@usuals.example', 'billie@usuals.example')
      RETURNING profile_id
  ), channels AS (
    INSERT INTO conversations (club_id, kind, name, topic)
      SELECT club.id, kind::conversation_kind, name, '' FROM club, (VALUES ('public', 'late-show'), ('private', 'projection-booth')) c (kind, name)
      RETURNING id, kind
  )
  INSERT INTO conversation_members (conversation_id, profile_id)
    SELECT channels.id, u.id FROM channels, auth."user" u
    WHERE u.email = 'avery@usuals.example' OR (u.email = 'billie@usuals.example' AND channels.kind = 'public')`);
owner.release();

// Every email the app sends, for the tests to open. They run in other processes, so they ask over HTTP.
const catcher = await catchMail();
const mailbox = createServer((_request, response) => response.end(JSON.stringify(catcher.mails)));
mailbox.listen(Number(port) + 1000, "127.0.0.1");

const next = spawn(process.execPath, ["node_modules/next/dist/bin/next", "start", "--port", port], {
  stdio: "inherit",
  env: {
    ...process.env,
    APP_DATABASE_URL: db.urls.app,
    AUTH_DATABASE_URL: db.urls.auth,
    BETTER_AUTH_SECRET: secret,
    BETTER_AUTH_URL: `http://127.0.0.1:${port}`,
    SIGN_UP_OPEN: "true",
    GOOGLE_CLIENT_ID: "test-client",
    GOOGLE_CLIENT_SECRET: "test-secret",
    GITHUB_CLIENT_ID: "test-client",
    GITHUB_CLIENT_SECRET: "test-secret",
    DISCORD_CLIENT_ID: "test-client",
    DISCORD_CLIENT_SECRET: "test-secret",
    NODE_OPTIONS: ["providers.ts", "links.ts"]
      .map((file) => `--import=${new URL(file, import.meta.url).href}`)
      .join(" "),
    CRON_SECRET: secret,
    PHOTOS_ON: "true",
    LINK_PREVIEWS_ON: "true",
    STORAGE_ENDPOINT: storage.settings.endpoint,
    STORAGE_REGION: storage.settings.region,
    STORAGE_BUCKET: storage.settings.bucket,
    STORAGE_ACCESS_KEY_ID: storage.settings.accessKeyId,
    STORAGE_SECRET_ACCESS_KEY: storage.settings.secretAccessKey,
    SMTP_HOST: "127.0.0.1",
    SMTP_PORT: String(catcher.port),
    SMTP_USER: "",
    SMTP_PASSWORD: "",
    EMAIL_FROM: "hello@usuals.example",
  },
});

for (const signal of ["SIGINT", "SIGTERM"] as const) process.on(signal, () => next.kill(signal));
next.on("exit", async (code) => {
  mailbox.close();
  await catcher.close();
  await Promise.all([db.drop(), storage.drop()]);
  process.exit(code ?? 0);
});
