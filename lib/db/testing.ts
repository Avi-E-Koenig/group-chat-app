import { randomBytes, randomUUID } from "node:crypto";
import pg from "pg";
import { type Database, connect, isLocal } from "./client.ts";
import { migrate } from "./migrate.ts";

const OWNER_URL = process.env.TEST_DATABASE_URL ?? "postgres://postgres:postgres@127.0.0.1:54329/postgres";
// Roles belong to the whole server, so parallel test files must agree on the password.
const PASSWORD = "test-only";

export type TestDb = {
  /** Connected as the app: RLS applies. */
  app: Database;
  /** Sees everything. For arranging a test and checking what is really stored. */
  owner: pg.Pool;
  /** The app role with no user set and no helper in the way. */
  raw: pg.Pool;
  /** Connected as Better Auth. */
  auth: Database;
  /** For starting the whole app against this database. */
  urls: { app: string; auth: string };
  drop: () => Promise<void>;
};

/** A freshly migrated database of its own for one test file. */
export async function createTestDb(): Promise<TestDb> {
  // The migration resets the app roles' passwords for the whole server, so never aim this at a real one.
  if (!isLocal(OWNER_URL)) throw new Error("Database tests only run against a Postgres on this machine");
  const name = `test_${randomBytes(6).toString("hex")}`;
  const url = new URL(OWNER_URL);
  url.pathname = name;
  const admin = new pg.Client({ connectionString: OWNER_URL });
  await admin.connect();
  try {
    await admin.query(`CREATE DATABASE ${name}`);
    // One migration at a time: two would race to create the roles. Closing the connection lets go of the lock.
    await admin.query("SELECT pg_advisory_lock(42)");
    await migrate(url.href, { app: PASSWORD, auth: PASSWORD });
    await admin.query("SELECT pg_advisory_unlock(42)");
  } catch (error) {
    await admin.end();
    throw error;
  }

  const owner = new pg.Pool({ connectionString: url.href });
  const as = (role: string) => Object.assign(new URL(url), { username: role, password: PASSWORD }).href;
  const urls = { app: as("usuals_app"), auth: as("usuals_auth") };
  const raw = new pg.Pool({ connectionString: urls.app });
  const app = connect(urls.app);
  const auth = connect(urls.auth);

  return {
    app: app.db,
    auth: auth.db,
    owner,
    raw,
    urls,
    async drop() {
      await Promise.all([owner.end(), raw.end(), app.close(), auth.close()]);
      // `end()` resolves before Postgres has let go of every connection, so give it a moment.
      for (let tries = 0; ; tries++) {
        try {
          await admin.query(`DROP DATABASE ${name}`);
          break;
        } catch (error) {
          if (tries === 40) throw error;
          await new Promise((resolve) => setTimeout(resolve, 50));
        }
      }
      await admin.end();
    },
  };
}

/**
 * Two clubs. In `run`: Ann, Ben and Cat, with a public channel (all three), a public one Cat hasn't joined, a
 * private one and a DM (both Ann and Ben). Dan is only in `film`, with one channel. One message in each.
 */
export async function seedTestClubs(owner: pg.Pool): Promise<void> {
  await owner.query(`
    INSERT INTO profiles (id, display_name, avatar_seed)
      SELECT id, initcap(id), id FROM unnest(ARRAY['ann', 'ben', 'cat', 'dan']) id;
    INSERT INTO clubs (id, name, crest, color_pair) VALUES
      ('run', 'Run', 'run', 'towpath'), ('film', 'Film', 'film', 'oxblood');
    INSERT INTO club_members (club_id, profile_id, role) VALUES
      ('run', 'ann', 'owner'), ('run', 'ben', 'admin'), ('run', 'cat', 'member'), ('film', 'dan', 'owner');
    INSERT INTO conversations (id, club_id, kind, name, last_seq) VALUES
      ('open', 'run', 'public', 'open', 1), ('unjoined', 'run', 'public', 'unjoined', 1),
      ('secret', 'run', 'private', 'secret', 1), ('dm', 'run', 'dm', NULL, 1), ('films', 'film', 'public', 'films', 1);
    INSERT INTO conversation_members (conversation_id, profile_id) VALUES
      ('open', 'ann'), ('open', 'ben'), ('open', 'cat'), ('unjoined', 'ann'), ('secret', 'ann'), ('secret', 'ben'),
      ('dm', 'ann'), ('dm', 'ben'), ('films', 'dan');
    INSERT INTO messages (id, conversation_id, seq, author_id, client_msg_id, body)
      SELECT 'm_' || c.id, c.id, 1, (SELECT min(profile_id) FROM conversation_members WHERE conversation_id = c.id),
        uuidv7(), 'in ' || c.id
      FROM conversations c;
    INSERT INTO realtime_jobs (kind, profile_id) VALUES ('revoke', 'ann');
  `);
}

export const newClientId = () => randomUUID();

/**
 * Replies to the message with this text, and lets everyone into the thread who should be: its author, whoever replies
 * and whoever is mentioned. Nothing in the app can do this yet. Returns the reply's seq.
 */
export async function reply(db: TestDb, authorId: string, parent: string, body: string): Promise<number> {
  const { rows } = await db.owner.query(
    `WITH parent AS (SELECT id, conversation_id, author_id FROM messages WHERE body = $2), next AS (
       UPDATE conversations c SET last_seq = last_seq + 1 FROM parent WHERE c.id = parent.conversation_id RETURNING last_seq
     ), sent AS (
       INSERT INTO messages (conversation_id, seq, author_id, client_msg_id, body, parent_id)
         SELECT conversation_id, last_seq, $1, uuidv7(), $3, id FROM parent, next RETURNING *
     ), mentioned AS (
       SELECT m.profile_id FROM sent JOIN conversation_members m USING (conversation_id)
         WHERE $3 LIKE '%<@' || m.profile_id || '>%' AND m.profile_id <> $1
     ), members AS (
       INSERT INTO thread_members (thread_id, conversation_id, profile_id, last_read_seq)
         SELECT parent_id, conversation_id, person, seq - 1 FROM sent, (
           SELECT author_id FROM parent UNION SELECT $1 UNION SELECT profile_id FROM mentioned
         ) people (person)
         ON CONFLICT DO NOTHING
     ), notified AS (
       INSERT INTO notifications (recipient_id, kind, conversation_id, message_id, seq)
         SELECT profile_id, 'mention', conversation_id, id, seq FROM sent, mentioned
     )
     SELECT seq FROM sent`,
    [authorId, parent, body],
  );
  return rows[0].seq;
}
