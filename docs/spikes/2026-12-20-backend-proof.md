# Proving spike: Neon + Ably + Neon Object Storage (2026-12-20)

**Result: all three risks pass, with five rules the app must follow (below).** The stack in [backend options](../plan/backend-options.md) holds; the ADRs that supersede 0002 and 0004 can be written.

The spike is throwaway code in [`spike/`](../../spike/), run against the real services from [provisioning](../plan/provisioning.md). Each script prints PASS/FAIL and cleans up after itself. Run any of them with:

```sh
cd spike && npm ci
set -a; . ~/.config/usuals/.env; set +a
node rls.mjs   # or ably-revoke.mjs, upload.mjs, upload-limits.mjs
```

GPT named these three risks in its review of the options ([review](../ai/reviews/2026-12-20-backend-options-gpt.md)); Avi asked for a spike before any ADR.

## Rules the app must follow

1. **Set the user only inside a transaction:** `BEGIN; SELECT set_config('app.user_id', $1, true); …; COMMIT`, through one helper. Never the session form (`set_config(…, false)` or `SET app.user_id`); a CI check should reject it. (Check 1, G and H.)
2. **Connect as a role that doesn't own the tables and lacks BYPASSRLS;** the owner role runs migrations only. (Check 1.)
3. **Issue Ably tokens with Ably's clock** (`queryTime: true` on the server client) **and set `disconnectedRetryTimeout` to ~2 s on the browser client.** Without both, a removed user can be locked out of every channel for ~20 s. (Check 2.)
4. **Use the new Ably packages:** `@ably/pubsub-server` on the server, `@ably/pubsub-device` in the browser. The classic `ably` package is refused on this account. (Check 2.)
5. **Sign the content-type header in upload URLs** (`signableHeaders: new Set(['content-type'])`), and check the stored file's real type (magic bytes) before showing it. (Check 3.)

## Check 1: database access rules on shared connections

**Risk:** Neon's pooler (PgBouncer, transaction mode) hands one server connection to many requests in turn. If a user ID set for one request survives on the connection, the next request sees the wrong user's private messages.

**Setup:** 40 users, each a member of their own channel plus one shared channel; RLS on `messages` keyed on `current_setting('app.user_id', true)`; queried through the pooled URL as a fresh non-owner role (`rolbypassrls = false`, checked).

| #   | What                                                                                       | Result                                                                  |
| --- | ------------------------------------------------------------------------------------------ | ----------------------------------------------------------------------- |
| A   | node-postgres through the pooler, 1,500 concurrent scoped transactions, random users       | **PASS** 1500/1500 saw only their own channels                          |
| B   | A interleaved with 750 unscoped queries (no user set)                                      | **PASS** scoped correct; every unscoped query saw 0 rows (fails closed) |
| D   | Neon serverless driver, WebSocket Pool, 600 scoped transactions                            | **PASS** 600/600                                                        |
| E   | Neon serverless driver, HTTP `transaction([...])`, 300 requests                            | **PASS** 300/300                                                        |
| F   | HTTP driver, no user set, 100 queries                                                      | **PASS** 0 rows each                                                    |
| G   | Negative control: 100 session-level `set_config(…, false)` mixed with 200 unscoped queries | **192/200 unscoped queries saw another user's rows**                    |
| H   | After G, 100 unscoped queries on the HTTP driver                                           | **11/100 saw rows**: the leak crosses drivers                           |

What the negative control shows: one session-level setting anywhere poisons pooled connections for everyone, whichever driver they use. The first run happened to show this by accident. G ran before F, F failed, and the order was fixed so F runs clean. That's why rule 1 is a code-level guard, not a convention.

Timing (from this laptop, Israel → Frankfurt): the HTTP driver did 300 transactions in ~1 s, the TCP pool 1,500 in ~18 s. The HTTP driver's single round trip per transaction suits Vercel functions; to be measured again from Vercel's region.

## Check 2: removing a member in Ably

**Risk:** a member removed from a private channel keeps receiving its live events.

**Setup:** mirrors the planned flow, plus a control member who stays subscribed. That proves the messages the removed user must not get were really delivered (added after GPT's review: the first version ignored publish failures). The server publishes (API key). The browser client connects with tokens from our auth endpoint, whose capability lists only the user's current channels plus their personal channel. On removal: delete the membership, then `revokeTokens([{ type: 'clientId', value }])`. During removal a message is published every 100 ms. 3 trials.

| What                                                                      | Result                                                                                                                       |
| ------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------- |
| Delivery while a member                                                   | 67–225 ms                                                                                                                    |
| Connection cut after the revoke call                                      | **70–190 ms** (`40141 token revoked`)                                                                                        |
| Messages received after the revoke call returned                          | **0** in every trial, while a control member who stayed received all 15–16 published in the window (every publish succeeded) |
| Messages received after reconnecting                                      | **0**                                                                                                                        |
| Re-attach with a fresh token from our endpoint                            | **refused** `40160` (capability)                                                                                             |
| Client back online (other channels) with `disconnectedRetryTimeout: 2000` | ~3.1 s, no manual reconnect                                                                                                  |

Found along the way:

- **New Ably accounts bill by monthly active users and refuse the classic `ably` package** (error 40168). Free plan under this pricing: 500 MAU, 500 concurrent connections, 6M messages/month, 200 presence members per channel ([limits](https://ably.com/docs/platform/pricing/limits)). Better than the 200 connections we assumed. Guests don't connect to Ably, so they don't count.
- **The token the client fetches during the revocation is revoked too,** so the client waits for its retry timer (Ably default ~15 s) with every channel down. Hence rule 3's short retry.
- **This machine's clock was 1.4 s behind Ably's.** Tokens timestamped with the local clock looked older than the revocation and were revoked for ~20 s. `queryTime: true` fixed it. Server clocks on Vercel are probably accurate (not checked), but the option costs one extra request and removes the dependency.
- One trial received a message at +167 ms, before that trial's revoke call returned. The removal window is the revoke round trip (~0.1–0.2 s), so the app should revoke before it publishes anything about the removal.

## Check 3: photo uploads from the browser

**Risk:** direct browser uploads to Neon Object Storage fail on CORS, give no progress, or leave read links that never expire.

**Setup:** a local page on `http://localhost:4173` gets presigned URLs from a stand-in `/presign` endpoint, and headless Chromium uploads an 8 MB file with `XMLHttpRequest`.

| What                                          | Result                                                                                                                 |
| --------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------- |
| Browser PUT, 8 MB, presigned                  | **PASS** 200 in 1.3 s                                                                                                  |
| Upload progress events                        | **PASS** 7 events: 2, 8, 17, 59, 76, 92, 100 %                                                                         |
| Browser GET through a 5 s signed link         | **PASS** 200, all 8,388,608 bytes                                                                                      |
| Same link after it expired                    | **PASS** 403 `Request has expired`                                                                                     |
| CORS                                          | preflight 200, `Access-Control-Allow-Origin: *`, no setup needed                                                       |
| PUT larger or smaller than the signed size    | **PASS** 403, nothing stored                                                                                           |
| PUT with a different content type than signed | **FAIL by default**: 200, an HTML file stored where a JPEG was signed. **PASS** with content-type signed (rule 5): 403 |

The default-signing gap matters: someone could upload HTML or SVG through a photo link. Signing the header blocks a mismatch, but the browser still picks the declared type, so the app also checks the real type after upload.

CORS allows any origin. That's acceptable because every write needs a signature our server issued. Restricting it to our origin wasn't explored.

## Not covered

- Latency from Vercel's region rather than this laptop.
- Drizzle on top of the helper (the spike used raw SQL; Drizzle's `transaction` + `sql` should map directly).
- Browsers other than Chromium for uploads.
- Neon's pooler under real connection pressure (the spike peaked at 20 clients).
