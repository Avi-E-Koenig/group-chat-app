// Spike 1: does Postgres RLS keyed on a per-transaction setting stay isolated
// when requests share pooled connections (Neon's PgBouncer, transaction mode)?
//
// Pattern under test (the app's plan):
//   BEGIN; SELECT set_config('app.user_id', $1, true); <queries>; COMMIT;
// run as a non-owner role without BYPASSRLS, so RLS applies.
//
// Throwaway: creates schema `spike` and a fresh role `spike_app_<random>` per run
// (a fresh name so pooled server connections from earlier runs can't carry over),
// drops both at the end.
// Usage: set -a; . ~/.config/usuals/.env; set +a; node rls.mjs
import crypto from 'node:crypto'
import pg from 'pg'
import { Pool as NeonPool, neon, neonConfig } from '@neondatabase/serverless'
import ws from 'ws'

neonConfig.webSocketConstructor = ws

const USERS = 40 // user u<i> belongs to channel i and to shared channel 0
const OWNER_URL = process.env.DATABASE_URL_UNPOOLED
const POOLED_URL = process.env.DATABASE_URL
if (!OWNER_URL || !POOLED_URL) throw new Error('DATABASE_URL and DATABASE_URL_UNPOOLED required')

const appPassword = crypto.randomBytes(24).toString('base64url')
const ROLE = `spike_app_${crypto.randomBytes(4).toString('hex')}`
const appUrl = (() => {
  const u = new URL(POOLED_URL)
  u.username = ROLE
  u.password = appPassword
  return u.toString()
})()

const owner = new pg.Client({ connectionString: OWNER_URL })
await owner.connect()

async function setup() {
  await owner.query(`
    DROP SCHEMA IF EXISTS spike CASCADE;
    CREATE SCHEMA spike;
    CREATE TABLE spike.members (channel_id int NOT NULL, user_id text NOT NULL, PRIMARY KEY (channel_id, user_id));
    CREATE TABLE spike.messages (id serial PRIMARY KEY, channel_id int NOT NULL, body text NOT NULL);
    ALTER TABLE spike.messages ENABLE ROW LEVEL SECURITY;
    ALTER TABLE spike.messages FORCE ROW LEVEL SECURITY;
    CREATE POLICY member_read ON spike.messages FOR SELECT USING (
      EXISTS (SELECT 1 FROM spike.members m
              WHERE m.channel_id = messages.channel_id
                AND m.user_id = nullif(current_setting('app.user_id', true), ''))
    );`)
  const members = []
  for (let i = 1; i <= USERS; i++) members.push(`(${i}, 'u${i}')`, `(0, 'u${i}')`)
  await owner.query(`INSERT INTO spike.members VALUES ${members.join(',')}`)
  await owner.query(`INSERT INTO spike.messages (channel_id, body)
                     SELECT c, 'msg ' || n FROM generate_series(0, ${USERS}) c, generate_series(1, 5) n`)
  await owner.query(`CREATE ROLE ${ROLE} LOGIN NOBYPASSRLS PASSWORD '${appPassword}'`)
  await owner.query(`GRANT USAGE ON SCHEMA spike TO ${ROLE};
                     GRANT SELECT ON ALL TABLES IN SCHEMA spike TO ${ROLE};`)
}

async function teardown() {
  await owner.query('DROP SCHEMA IF EXISTS spike CASCADE')
  // The role owns nothing; its grants went with the schema.
  await owner.query(`DROP ROLE IF EXISTS ${ROLE}`)
  await owner.end()
}

const expected = (user) => `0,${user.slice(1)}`
const rand = () => `u${1 + Math.floor(Math.random() * USERS)}`
const channelsOf = (rows) => [...new Set(rows.map((r) => r.channel_id))].sort((a, b) => a - b).join(',')

// The app pattern on any pg-compatible Pool (node-postgres or Neon's WebSocket Pool).
async function scopedRead(pool, user) {
  const c = await pool.connect()
  try {
    await c.query('BEGIN')
    await c.query("SELECT set_config('app.user_id', $1, true)", [user])
    const { rows } = await c.query('SELECT channel_id FROM spike.messages')
    await c.query('COMMIT')
    return rows
  } catch (e) {
    await c.query('ROLLBACK').catch(() => {})
    throw e
  } finally {
    c.release()
  }
}

async function run(name, n, fn) {
  const t0 = Date.now()
  const results = await Promise.all(Array.from({ length: n }, (_, i) => fn(i)))
  const bad = results.filter((r) => !r.ok)
  console.log(`${bad.length ? 'FAIL' : 'PASS'} ${name}: ${n - bad.length}/${n} ok in ${Date.now() - t0} ms`)
  for (const b of bad.slice(0, 3)) console.log('   e.g.', b.detail)
  return { name, n, failures: bad.length }
}

const report = []
const sql = neon(appUrl)
try {
  await setup()
  const { rows: [who] } = await owner.query(
    "SELECT rolbypassrls, rolsuper FROM pg_roles WHERE rolname = $1", [ROLE])
  console.log(ROLE, 'bypassrls:', who.rolbypassrls, 'superuser:', who.rolsuper)

  const pgPool = new pg.Pool({ connectionString: appUrl, max: 20 })

  // A + B interleaved: scoped reads for random users, and unscoped reads that
  // must see nothing, all at once on the same pool.
  report.push(await run('A. node-postgres via pooler: scoped tx sees only own channels', 1500, async () => {
    const u = rand()
    const got = channelsOf(await scopedRead(pgPool, u))
    return { ok: got === expected(u), detail: `${u} saw ${got}` }
  }))
  report.push(await run('B. A + unscoped queries interleaved: unscoped sees 0 rows (fails closed)', 1500, async (i) => {
    if (i % 2) {
      const u = rand()
      const got = channelsOf(await scopedRead(pgPool, u))
      return { ok: got === expected(u), detail: `${u} saw ${got}` }
    }
    const { rows } = await pgPool.query('SELECT channel_id FROM spike.messages')
    return { ok: rows.length === 0, detail: `unscoped saw ${rows.length} rows` }
  }))


  // D. Neon serverless driver, WebSocket Pool, same pattern.
  const neonPool = new NeonPool({ connectionString: appUrl, max: 20 })
  report.push(await run('D. @neondatabase/serverless Pool (WebSocket): scoped tx', 600, async () => {
    const u = rand()
    const got = channelsOf(await scopedRead(neonPool, u))
    return { ok: got === expected(u), detail: `${u} saw ${got}` }
  }))
  await neonPool.end()

  // E. Neon HTTP driver: one HTTP transaction per request.

  report.push(await run('E. @neondatabase/serverless HTTP transaction: scoped', 300, async () => {
    const u = rand()
    const [, rows] = await sql.transaction([
      sql`SELECT set_config('app.user_id', ${u}, true)`,
      sql`SELECT channel_id FROM spike.messages`,
    ])
    const got = channelsOf(rows)
    return { ok: got === expected(u), detail: `${u} saw ${got}` }
  }))
  report.push(await run('F. HTTP driver, no setting: sees 0 rows', 100, async () => {
    const rows = await sql`SELECT channel_id FROM spike.messages`
    return { ok: rows.length === 0, detail: `unscoped saw ${rows.length} rows` }
  }))
  // G. Negative control (runs last: it poisons pooled connections): a session-level setting (is_local = false) outside a
  // transaction. Expected to leak to other requests through the pooler; this is
  // why the app must only ever use the transaction-local form.
  {
    const leaks = await Promise.all(Array.from({ length: 300 }, async (_, i) => {
      if (i % 3 === 0) {
        await pgPool.query("SELECT set_config('app.user_id', $1, false)", [rand()])
        return 0
      }
      const { rows } = await pgPool.query('SELECT channel_id FROM spike.messages')
      return rows.length ? 1 : 0
    }))
    const leaked = leaks.reduce((a, b) => a + b, 0)
    console.log(`INFO G. negative control, session-level set_config: ${leaked}/200 unscoped queries saw another user's rows`)
    report.push({ name: 'G. negative control (session-level setting leaks)', n: 200, leaked })
  }
  await pgPool.end()

  // H. After G: does the leak reach a different driver on the same pooler?
  {
    const counts = await Promise.all(Array.from({ length: 100 }, async () => (await sql`SELECT channel_id FROM spike.messages`).length))
    const leaked = counts.filter(Boolean).length
    console.log(`INFO H. after G, HTTP driver unscoped queries that saw rows: ${leaked}/100`)
    report.push({ name: 'H. leak crosses drivers (HTTP after G)', n: 100, leaked })
  }
} finally {
  await teardown()
  console.log(`teardown: schema spike and role ${ROLE} dropped`)
}
console.log('JSON', JSON.stringify(report))
