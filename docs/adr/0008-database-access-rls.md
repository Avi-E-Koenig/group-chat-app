# 0008. Database access: RLS with a transaction-local user, non-owner role

- **Status:** accepted, 2026-12-20 (Avi: "I approve").
- **Decided by:** Avi.
- **Drafted by:** Claude Code. **Raised by:** GPT as a P0 risk ([options review](../ai/reviews/2026-12-20-backend-options-gpt.md)). **Reviewed by:** GPT ([ADR review](../ai/reviews/2026-12-20-adrs-gpt.md)).
- **Evidence:** the [spike](../spikes/2026-12-20-backend-proof.md), check 1.

## Context

Supabase passed the user to Postgres through its own JWT handling. On Neon, our server connects through a pooler (PgBouncer, transaction mode) that hands one server connection to many requests in turn. RLS still works, but the user has to be set per request in a way that can't outlive the request.

The spec requires that private content reach only a channel's members, and that a request with no session gets nothing.

## Decision

- **Every app query runs in a transaction that first sets the user:** `SELECT set_config('app.user_id', $1, true)`. The `true` (transaction-local) is the point: the setting dies at COMMIT, so the next request on the same pooled connection starts clean.
- **One helper**, `withUser(userId, tx => …)` over Drizzle's interactive `transaction`, is the only way app code reaches the database.
- **Driver:** Neon's serverless **WebSocket Pool**, which gives interactive transactions. Neon's HTTP driver only runs a prebuilt array of statements, so it can't serve `withUser`; it stays an option for single-statement reads if latency demands it.
- **Policies read `nullif(current_setting('app.user_id', true), '')`**, so a missing user matches nothing: the query fails closed.
- **Three roles:**
  - `owner` runs migrations and creates the foreign keys across the auth and app tables.
  - `auth` (Better Auth) gets DML on its own tables only.
  - `app` is a non-owner role without BYPASSRLS. It runs the app, with RLS on every app table, and reads users through a profile table keyed by the auth user ID.
- **A CI check rejects the session form:** `set_config(…, false)`, `SET app.`, or `SET SESSION`, anywhere in app code.

## Why

The spike's negative control: one session-level setting, mixed into ordinary traffic, leaked another user's rows into 192 of 200 unscoped queries, and into 11 of 100 queries on a _different_ driver. When one slip exposes everyone, a convention isn't enough; hence the helper and the CI check.

## Amended while building (2026-12-22)

- **Policy tests run on a throwaway Postgres 18**, locally and in CI, not on a Neon branch. Same major version, no secret, and a run takes about a second. What only Neon can show, isolation through its real pooler and driver, is checked with `pnpm db:check`. Claude changed this because auto mode blocked creating a Neon API key; Avi can reverse it.
- **Messages are written only by the database function `access.send_message`.** The app has no right to insert a message or move a counter, so it can't forge an author, a time or a seq.
- **Read positions follow the same rule.** `access.mark_read` moves only your own, forward, never past the newest message. Members can see each other's membership rows, so the app may not select that column at all: what someone has read shows to nobody else. `access.unread` answers only for whoever asks.
- **Limit:** this guards against a forgotten filter, not SQL injection, which could set another user. Values only ever reach a query as parameters.

## Consequences

- The spike proved the mechanism, not our policies. It tested reads on one table, with membership rows left unrestricted. Stage 1's integration tests, run as `app` against a Neon branch, must cover:
  - reads and writes (`WITH CHECK`) on every table;
  - membership policies that reference each other (recursion);
  - DMs, removal, private channels;
  - and "no user set → zero rows".
- The guest-data route never reaches the database. Cron uses its own path with narrow grants.
- Test the Better Auth adapter's actual grants under the `auth` role before relying on the split.
- Measure latency from Vercel's Frankfurt region in stage 1; the spike timed from Israel.
  Measured on the live site on 2026-12-24, 25 requests each: a request that checks the session and reads the clubs, the
  unread counts or Activity takes 45 to 65 ms longer (median) than one that Vercel answers without our code. That covers
  our code and all of its queries together, so a single query takes less. The app and the database are both in Frankfurt.
