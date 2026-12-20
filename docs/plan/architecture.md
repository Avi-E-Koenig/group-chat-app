# Architecture and delivery plan

> **Status:** v1, proposed. Not yet approved by Avi; open decisions are at the end.
> **Authors:** drafted by Claude Code, red-teamed by GPT (Codex CLI), decided by Avi.
> This plan is expected to change. Each revision gets a line below and a PR, so the history shows how it moved.

## Revisions

- **v0** (2026-12-20): Claude's first draft from Avi's brief (focus: sockets/events, code quality, a faster split CI/CD).
- **v1** (2026-12-20): GPT review folded in; see [the review and what was accepted](../ai/reviews/2026-12-20-architecture-gpt.md).

## Goal

- Guru product challenge, full-stack portfolio demo: a reviewer sees live chat working within 60 s (guest login, two tabs).
- Interview signal this time: getting real-time right (ordering, missed messages, reconnects, no duplicate sends), not just CRUD.

## Stack (your call)

- Reuse Next.js App Router + Supabase (Postgres, Auth, Storage, Realtime) + Vercel. The pipeline is known and the row-level-security (RLS) work carries over.
- Vercel functions can't hold sockets, so Supabase Realtime is the socket layer. Our own WebSocket server was rejected: GPT agrees it's unneeded at this scale.
- Free tier ([Realtime limits](https://supabase.com/docs/guides/realtime/limits), checked 2026-12-20): 200 concurrent connections, 100 msg/s, 20 presence events/s, 2M msg/month. Guest abuse is the main cost risk.

## Real-time model: "Postgres decides, sockets only nudge"

- Broadcast is best-effort: no guaranteed delivery, order or replay. Every socket event is a hint, and the database is the truth.
- Writes go through RPCs: identity from auth.uid() and a fixed search_path. SECURITY DEFINER only where RLS can't express the rule, with minimal execute grants.
- No duplicate sends: unique (sender_id, client_msg_id) is checked before a seq is allocated, and a retry returns the original row.
- Each channel has a gapless seq from a locked counter row (negligible contention at this scale). Deletes leave tombstones, so seq stays gapless.
- Fan-out: triggers call realtime.send with explicit, versioned payloads (zod contracts), not row-shaped broadcast_changes. Private topics are checked by RLS SELECT policies on realtime.messages.
- Ephemeral state uses separate topics: typing is a client broadcast (debounced, expires on its own); presence is scoped to the active club. INSERT policies stop clients from forging message events.
- Subscriptions: one active conversation topic plus a private per-user inbox topic for sidebar/unread updates. We never subscribe to every channel.
- Catch-up handshake: subscribe → wait for SUBSCRIBED → buffer events → fetch from the DB → merge and dedupe → drain the buffer. Repeat on reconnect.
- The contiguous cursor only advances without gaps: if 103 arrives before 102, it stays at 101 and refetches.
- Re-sync the visible window on focus, on reconnect and periodically. This catches a lost last message, edits, deletes, reactions, previews and RSVPs, which seq alone misses.
- Unread: a per-member last_read_seq that only moves forward (GREATEST), only when the message was actually seen. Own messages don't count. Notifications are rows keyed by (recipient, event), separate from read position.
- Membership removal on a live socket is tested; removed members are refetched or kicked.
- Link previews: fetched by a Node route or worker. HTTPS only, every DNS answer checked against private IPv4/IPv6 ranges, the IP pinned at connect, every redirect re-checked, port and size caps, timeouts. If that can't be guaranteed, previews stay off. No pg_net.
- Photos: private bucket, RLS by membership, signed URLs, resized in the browser. Search: Postgres full-text search, where RLS hides messages the user can't see.

## Structure

- Client state: TanStack Query is the only server-state cache. Our own pure reconcile reducer and subscription lifecycle feed it.
- `lib/domain` (pure) · `lib/realtime/{contracts,transport,subscriptions,reconcile}` · `lib/db` (typed RPCs) · `app/` feature folders · `supabase/` (migrations, seed, tests).
- Supabase adapters stay separate from the pure logic and from the React hooks.

## Testing

- Unit/property tests: the reducer must settle on server order under shuffled, duplicated and dropped events, including a dropped last event.
- DB tests: RPCs and RLS as real users. Unauthorized joins, forged events, concurrent duplicate sends, membership removal.
- E2E: two browser contexts watching each other; drop the socket, catch up after reconnect, retry a send.

## CI/CD: target app PR 3–5 min (was 6–19), release 3–6 min (was 8–10)

- A changes-classifier job (10 s) routes each PR to path-filtered parallel jobs:
  - static (lint, types, unit): 60–90 s;
  - db (migrations, RPC, RLS): 2–3 min, only on supabase/db/auth/contracts changes;
  - Chromium critical flows: 3–5 min, with Realtime kept on.
- One required aggregate check (always() runs). It fails on any unexpected skip, failure or cancel, so path filters can't skip required checks.
- Docs-only PR < 30 s. All three engines and the full e2e suite run nightly or on demand, not on every PR.
- On main: production build and the staging migration + smoke run in parallel. A serialized production gate then runs migrate → deploy → smoke in 1–2 min.
- Deploys use vercel pull + vercel build --prod, then deploy --prebuilt --prod of the same output. Git integration is for previews only.
- Schema changes are expand/contract: expand before dependent code, contract in a later release. Stale commits are blocked from deploying.
- Measure before sharding e2e: starting the local Supabase stack repeatedly can eat the gain.

## Open decisions for you

1. Same stack (Next + Supabase + Vercel)? Recommended: yes.
2. Link previews: build the hardened fetcher, or ship without and add later?
3. Product decisions (threads, phone navigation, notifications): grill them after reading the starter spec.

## Next steps

- Download the starter → read spec + brand kit → grill → /to-spec → tickets → orchestrator + parallel workers. Build the CI skeleton first, so workers never wait on it.
