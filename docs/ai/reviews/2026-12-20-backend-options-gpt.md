# GPT review: backend options without Supabase

- **Date:** 2026-12-20 · **Reviewer:** GPT via Codex CLI, read-only, through the watchdog wrapper (40 s each run).
- **Context:** Avi ruled out a paid Supabase tier and asked to explore Neon plus free complements.

## Run 1: Neon vs staying on Supabase (verbatim)

GPT was asked before Avi ruled out a paid tier; it recommended staying on Supabase and pausing the other app.

**Verdict — (a) Stay on Supabase and pause the other app**, assuming it can tolerate downtime.

Confidence labels reflect the supplied brief and engineering judgment. No external verification performed.

**1. Privacy and revocation**

- Neon + Ably is viable, but capability tokens alone fail the hard rule.
- Ably capabilities authorize channel access until expiry or effective revocation [High]. Short TTL merely bounds exposure.
- Opaque channel names prevent guessing, not continued access.
- Supabase Postgres Changes checks RLS per delivered event [High]. Broadcast/Presence do not provide equivalent guarantees [High].
- Safe design — publish content-free invalidations, fetch content through membership-checked queries. Protect photos similarly.
- If typing/presence is confidential, rotate channel epochs on membership changes and restrict publishing to current members.
- Define revocation at authorization time. Already-delivered content cannot be recalled.

**2. Consistency and publishing**

- Insert message + outbox row atomically. Preserve `seq`, `client_msg_id` and stable `event_id`.
- Claim rows with leases, publish, mark delivered. Expect duplicate delivery after crashes.
- Serialize publishing per channel or buffer by `seq`. Clients deduplicate and backfill gaps from Postgres.
- Vercel `after()` supports post-response work [High], but offers no durable retry guarantee [High].
- Hobby daily cron [High] is inadequate for chat recovery. Use an external frequent scheduler or durable worker.
- Client reconnect must reconcile against Postgres even when publishing fails silently.

**3. Free-tier survivability**

- Neon 100 CU-hours/month and mandatory five-minute idle suspension [High]. At 0.25 CU continuously, consumption reaches ~183 hours/month.
- Frequent outbox polling can defeat suspension. Prefer event-driven dispatch.
- Ably 200 connections [High], budget for 200 active channels [Medium, conflicting docs].
- 100 connected users + 100 distinct active rooms exhaust that channel budget. Shared rooms count once.
- Ably 6M messages/month [High] ≈ 200k/day. Fan-out and presence traffic consume quota [High].
- Blob 2,000 uploads/month and 30-day lockout [High] make photos fragile. Compress, enforce quotas and retain headroom.
- Require private object access with membership checks. Permanent public URLs violate the rule.
- Months of small-beta operation are plausible. Uncontrolled public signup is risky.

**4. Local development and CI**

- Use local Postgres per agent for fast deterministic tests. Neon branches for integration previews.
- Neon Free permits ten branches/project [High]. Automate cleanup.
- Ably lacks a local emulator [Medium]. Implement a fake realtime adapter with duplicates, delays and disconnects.
- Run isolated live Ably integration tests using unique channel prefixes and two authenticated browser contexts.
- Explicitly test revoked subscribers retaining valid tokens, missed events and publisher crashes.

**5. [What it shows] and build cost**

- Supabase demonstrates pragmatic delivery, SQL, RLS and concurrency correctness.
- Neon demonstrates distributed systems, authorization boundaries and failure recovery if implemented rigorously.
- Estimate **5–10 additional engineering days** for a robust Neon variant, excluding migration [Medium]. More ongoing operational burden.

**6. Recommendation**
Choose **(a)**. The scarce resource is a project slot, while the Neon alternative introduces a publisher, retry infrastructure, cross-service authorization and several independent quotas. Preserve the existing ADRs and `ChatSource` abstraction. If both existing apps must remain live, choose **(b)** with content-free notifications and authenticated reads. A hybrid retaining Supabase still needs a project slot [High] and leaves the original constraint unresolved.

## Run 2: the candidate stack in [backend-options.md](../../plan/backend-options.md) (verbatim)

## 1. Wrong facts / risky assumptions

_Document-only review. Provider quotas and current API capabilities are unverified._

- **High** — DO ownership doesn't guarantee immediate revocation. A missed membership-change notification leaves unauthorized sockets connected.
- **High** — A signed short-lived token proves authorization at issuance. Expiry alone doesn't terminate an established WebSocket.
- **High** — “RLS survives” understates the change. The application becomes the trusted identity provider for Postgres.
- **High** — B2 signed reads cannot enforce membership after issuance. Removed members retain access until URL expiry.
- **High** — “ADR 0004 is superseded” understates the architectural impact. Auth, storage, subscriptions, CI and deployment all change.
- **Medium** — Ably's revocation capabilities deserve verification before assuming token expiry is the only mechanism.
- **Medium** — Verify Neon's free storage allowance, B2 browser upload compatibility and DO free-tier accounting before committing.

## 2. Biggest design risks

| Priority | Risk                  | Required mitigation                                                                                                                                                                                                    |
| -------- | --------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| P0       | DO authorization      | Validate identity, channel, audience and expiry. Authenticate server publishes independently. Reject client-forged durable events.                                                                                     |
| P0       | Revocation            | Check current membership before private fan-out or use membership-versioned topics. Handle missed kicks, hibernation, reconnects and session revocation. Even empty hints disclose private activity.                   |
| P0       | Pooled RLS            | Use `set_config('app.user_id', $1, true)` inside an explicit transaction. Every protected query must use that same Drizzle transaction handle. Never use session-scoped settings.                                      |
| P0       | RLS isolation         | Non-owner, no `BYPASSRLS`, fail closed on missing/empty settings. Test alternating identities and rollback through the actual Neon pooler.                                                                             |
| P0       | Better Auth           | Separate auth and application roles. Resolve sessions server-side before opening user-scoped transactions. Keep credential/session tables inaccessible to the application role.                                        |
| P1       | Commit → notify       | Vercel can die between commit and publish. Use a transactional outbox with idempotent delivery and a retry mechanism, or explicitly accept missed final events. Never fail a committed send because publishing failed. |
| P1       | Ordering              | Preserve locked transactional counters. DO arrival order can differ from commit order. Subscribe, acknowledge, buffer, fetch, reconcile and deduplicate.                                                               |
| P1       | Catch-up              | Message `seq` misses edits, reactions, deletions and RSVPs. Add a mutation cursor/change log or explicitly invalidate and refetch affected state. This also affects v3.                                                |
| P1       | Subscription topology | One DO per channel loses v3's user-wide subscription. Design background unread delivery and club presence before implementation.                                                                                       |
| P1       | B2 uploads            | Prove real-browser presigned PUT with CORS preflight, signed headers and progress. Validate ownership, size and actual file type before attachment. Handle orphan uploads and overwrites.                              |

## 3. Ably instead of DO

Ably removes socket lifecycle, infrastructure deployment and much reconnection work. Both options retain the commit-to-publish failure window, authorization design and database reconciliation. Ably requires a credible revocation strategy because even content-free private-channel events leak activity. DO offers greater control and stronger portfolio material, provided you actually demonstrate revocation, fault recovery and ordering. Ably is the lower-delivery-risk choice.

## 4. Recommendation

**Choose Neon + Drizzle + Better Auth + Ably + B2**, conditional on proving private-event revocation. Choose DO if realtime infrastructure itself is the portfolio centerpiece.

Estimated incremental effort for one experienced developer, including tests and deployment:

| Stack            | Additional engineering days vs Supabase |
| ---------------- | --------------------------------------: |
| Supabase v3      |                                Baseline |
| Neon + Ably + B2 |                                    +4–7 |
| Neon + DO + B2   |                                   +8–14 |

**Before committing**, spend 1–2 days proving pooled RLS isolation, private-channel revocation during a dropped notification, and browser-to-B2 uploads. Those three experiments could change the decision.

## What Claude did with it

- **Run 1:** overtaken by Avi's decision not to pay for a slot. Its warning (content-free events, fetch through checked queries) carried into run 2.
- **Run 2:** the P0/P1 risks are added to the options doc. Claude then checked the one point GPT marked medium confidence, Ably revocation: Ably documents a Token Revocation API, near-immediate by default.
- **For Avi:** Ably or Durable Objects, and whether to run the proving spike first.
