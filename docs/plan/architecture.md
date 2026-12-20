# Architecture and delivery plan

> **Status:** v3. Stack and transport decided by Avi (see [ADRs](../adr/)); the three design challenges are decided per stage.
> **Authors:** drafted by Claude Code, red-teamed by GPT (Codex CLI), decided by Avi.
> This plan is expected to change. Each revision gets a line below and a PR, so the history shows how it moved.

## Revisions

- **v0** (2026-12-20): Claude's first draft from Avi's brief (focus: sockets/events, code quality, a faster split CI/CD).
- **v1** (2026-12-20): GPT review folded in; see [the review and what was accepted](../ai/reviews/2026-12-20-architecture-gpt.md).
- **v2** (2026-12-20): read against the challenge's starter spec (`spec/technical-requirements.md`, `spec/milestones.md`). Added the guest data layer, the spec's revocation, preview and keep-alive rules, and delivery by FM's seven stages. Link previews are Core, so they're no longer optional. A second GPT round checked v2 against the spec ([review](../ai/reviews/2026-12-20-plan-v2-gpt.md)).
- **v3** (2026-12-20): Avi's decisions recorded. Stack confirmed after GPT's independent pick ([review](../ai/reviews/2026-12-20-stack-gpt.md)). Durable events move from database Broadcast to **Postgres Changes**, so access is re-checked per event and topic versioning is dropped. Ordering and preview-image choices settled.

## Goal

- Guru product challenge, full-stack portfolio demo: a reviewer sees live chat working within 60 s (guest URL with the live script; two member accounts for cross-window).
- Interview signal this time: getting real-time right (ordering, missed messages, reconnects, no duplicate sends), not just CRUD.

## Stack ([ADR 0002](../adr/0002-stack.md))

- Next.js App Router + Supabase (Postgres, Auth, Storage, Realtime) + Vercel. GPT, asked without being told our preference, ranked it first of six; Convex was second.
- Vercel functions can't hold sockets, so Supabase Realtime is the socket layer. Our own WebSocket server was rejected: GPT agrees it's unneeded at this scale.
- Email: reuse the Forward Email SMTP sender already set up for the previous project (Supabase's built-in mailer only reaches the project team).
- Keep-alive: a scheduled ping that reaches the database (a free Supabase project pauses after a week idle). Vercel's daily cron is enough; check that its log shows the pings.
- Free tier ([Realtime limits](https://supabase.com/docs/guides/realtime/limits), checked 2026-12-20): 200 concurrent connections, 100 msg/s, 20 presence events/s, 2M msg/month. Guests never connect to Realtime (they run locally), so sign-up abuse is the remaining cost risk.

## Real-time model: "Postgres decides, sockets only nudge"

- Broadcast is best-effort: no guaranteed delivery, order or replay. Every socket event is a hint, and the database is the truth.
- Writes go through RPCs: identity from auth.uid() and a fixed search_path. SECURITY DEFINER only where RLS can't express the rule, with minimal execute grants.
- No duplicate sends: the send RPC takes the channel lock first, then checks unique (sender_id, client_msg_id), then allocates the seq. Concurrent retries are serialized, and a retry returns the original row, so seq stays gapless.
- Sending and failed states live only on the client: reconnect with backoff, a visible connection state, and a failed message offering retry or discard.
- Each channel has a gapless seq from a locked counter row (negligible contention at this scale). Deletes leave tombstones, so seq stays gapless. **Differs from the spec**, which suggests a (timestamp, id) cursor with a catch-up from a little before it, because a message can commit after a later-timestamped one. A seq is allocated at commit under the lock, so it has no such window. Timestamps are still stored as `timestamptz(3)` (JavaScript's precision). History pagination uses a (createdAt, id) cursor; seq is for catch-up.
- Durable events (messages, edits, reactions, RSVPs, previews) reach clients through **Postgres Changes** ([ADR 0004](../adr/0004-live-events-postgres-changes.md)). Realtime checks the table's RLS for each event as it's delivered, so membership is live: a removed member stops receiving at once, with no topic versioning. Deletes aren't filtered by RLS, so rows are soft-deleted (tombstones). Payloads are table rows (parsed by the zod contracts), so event tables hold nothing a member of that channel shouldn't see, and channel names appear only as mention tokens resolved per viewer. Scale cost (one RLS check per subscriber per event) is irrelevant at tens of users. "Allow public access" is off from stage 1.
- Ephemeral state uses Broadcast/Presence on private topics: typing is a client broadcast (debounced, expires on its own); presence is scoped to the active club. INSERT policies on `realtime.messages` stop clients from forging them. Broadcast access is checked only at subscribe time, so a removed member's own tabs unsubscribe and refresh their token (BroadcastChannel); the leak window is typing/presence only, never content.
- Subscriptions: one Postgres Changes subscription per durable table for the signed-in user (RLS narrows it to their channels, which also drives unread counts for background channels), plus Broadcast/Presence for the active conversation only.
- Catch-up handshake: subscribe → wait for SUBSCRIBED → buffer events → fetch from the DB → merge and dedupe → drain the buffer. Repeat on reconnect.
- The contiguous cursor only advances without gaps: if 103 arrives before 102, it stays at 101 and refetches.
- Re-sync the visible window on reconnect, on focus and when a gap is detected; never on a timer (the spec forbids polling). Trade-off: a dropped _last_ event, with no later event to reveal the gap, waits for the next focus or reconnect.
- Unread: a per-member last_read_seq that only moves forward (GREATEST), only when the message was actually seen. Own messages don't count. Notifications are rows keyed by (recipient, event), separate from read position.
- Neither transport guarantees delivery (Broadcast Replay covers at most 25 private database broadcasts), so catch-up always comes from the database.
- Link previews (Core #12, following the spec's checklist): a Node.js route, never edge or Deno. http/https on standard ports only. Every DNS answer is checked with `ipaddr.js` ≥ 2.4 (unmapped first; `::/96` refused by hand), and a host that is already an IP literal is checked too, brackets stripped. The connection goes to the checked address (undici `Agent` with a custom `lookup`, answering `all: true` with an array). At most 3 redirects, each followed manually and re-checked. A 5 s total deadline and a 1 MB cap, 2xx `text/html` only. Reads og:title, description, image (+ width/height) and site_name, falling back to `<title>` and meta description, with entities decoded, relative image URLs resolved against the final URL, and https images only. Results are cached by URL, failures too (shorter), and each account has a rate limit. The message is sent first; the preview is fetched in `after()` and arrives as a follow-up event. No pg_net.
- Photos: resized in the browser (2048 px), uploaded straight to a private bucket with a signed upload URL (XHR or TUS, for a progress bar; Vercel caps request bodies at 4.5 MB). RLS by membership, signed read URLs.
- Meet-ups: stored as a local wall time plus an IANA time zone, so "tonight" and the countdown are right for a member who is travelling.
- Search: Postgres full-text search, where RLS hides messages the user can't see. Mentions of a private channel render per viewer (a locked "private channel" for non-members), so its name never leaks through search, mentions or unread counts.

## Guest data layer (from the spec; shapes the whole client)

- Guests never touch the database or storage. They run on an **in-browser store** seeded from `data/sample-clubs.json`. Everything they do is lost on reload.
- The UI talks to one **`ChatSource` interface** with two implementations: `SupabaseSource` (RPCs + Realtime) and `GuestSource` (local store). Built in stage 1, because adding a second source later is the expensive way round.
- Search, history, threads and unread counts run on the local store for guests. Photos use object URLs. Previews come from the sample data, and a link a guest posts stays plain.
- The guest script (`data/guest-script.json`) plays through **the same store action** as real Realtime events, so it renders, counts and announces exactly like them. It pauses in a hidden tab.
- Channels the guest isn't in (Back Row's #committee) are stripped to nameless stubs **on the server**, by the route that serves the guest data. They never reach the browser.
- No session, no data: the API **and direct database access** return nothing except sign-up, sign-in, reset, the guest-data route, and the cron ping (behind a secret).
- One local store is the guest's source of truth: guest writes and scripted events both update it before notifying the UI, so nothing a refetch does can erase a scripted message. Member and guest caches are keyed by identity and source; leaving guest mode clears subscriptions, timers, cache and object URLs.
- Script: played once per visit, timed by visible elapsed time, with simultaneous and thread-scoped typing kept. Times are rebased on arrival (`createdAt`, `editedAt`, `startsAt`, `lastReadAt`, `clearAt`).
- Agent members, their messages, DMs and script events (incl. the 62 s and 74 s ones) are filtered out unless we build that differentiator. Thread replies stay out of channels and counts until threads ship (stage 4).
- The stub is exactly `{ id, isPrivate: true }`. Tests check the route response, the JS bundle and the server-rendered data, and that `m_0173` renders a locked "private channel". Raw fixtures are never imported by client code.

## Structure

- Client state: TanStack Query is the only server-state cache. Our own pure reconcile reducer and subscription lifecycle feed it.
- `lib/domain` (pure) · `lib/realtime/{contracts,transport,subscriptions,reconcile}` · `lib/source/{supabase,guest}` (the `ChatSource` implementations) · `lib/db` (typed RPCs) · `app/` feature folders · `supabase/` (migrations, seed, tests).
- Supabase adapters stay separate from the pure logic and from the React hooks.

## Testing

- Unit/property tests: the reducer must settle on server order under shuffled, duplicated and dropped events, including a dropped last event.
- DB tests: RPCs and RLS as real users. Unauthorized joins, forged events, concurrent duplicate sends, membership removal.
- E2E: two browser contexts watching each other; drop the socket, catch up after reconnect, retry a send. Plus the spec's own checks (`spec/before-you-submit.md`): privacy probes as a non-member, `http://localhost` staying a plain link, guest mode in a private window.
- Contract tests: the same suite runs against both `ChatSource` implementations, with declared capability differences (previews, uploads, persistence, connectivity), so guest and member behaviour can't drift. Includes badges on inactive clubs, background-channel counts and no scroll stealing.
- Note: guest mode is local per tab, so cross-tab messaging is demonstrated with two member accounts, not two guest tabs.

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

## Delivery: FM's seven stages, each done on the live URL

1. Walking skeleton: deploy, auth, one club with two channels seeded from the sample data (author profiles without logins, two test accounts, fresh invite codes), live messages between two accounts, basic presence and typing, **both data sources**, and a guest URL playing the first three script events. **The CI skeleton lands here too**, so every later ticket gets fast CI from day one.
2. Messaging that holds up: optimistic and failed sends, reconnect with catch-up, pagination, unread across devices.
3. Clubs, channels, DMs and privacy; profiles and password reset; design challenge: moving between clubs and channels.
4. Meet-ups and RSVP, reactions, full presence; design challenge: threads.
5. Photos, link previews, search; design challenge: notification controls.
6. Guest mode polish, landing page, performance pass: Lighthouse and the interaction targets gated on both deployed URLs (landing and guest).
7. A differentiator, if any, and the README; `before-you-submit.md` passes.

Every stage: works at 375 px, keyboard-checked against `guidance/accessibility.md`, and works as a guest.

## Decisions

- Stack: Next.js + Supabase + Vercel ([ADR 0002](../adr/0002-stack.md)).
- Ordering: per-channel seq for catch-up, (createdAt, id) for history ([ADR 0003](../adr/0003-message-ordering.md)).
- Live events: Postgres Changes for durable events, Broadcast/Presence for ephemeral ones ([ADR 0004](../adr/0004-live-events-postgres-changes.md)).
- Preview images: copied to our storage with the same address checks and a 1 MB cap ([ADR 0005](../adr/0005-preview-images-copied.md)).
- Design challenges (threads, moving between clubs and channels, notification controls): decided when their stage comes (stages 3–5).
- Later: whether to build a differentiator (#4 multi-user e2e fits the testing focus; #1 agents in the chat is the flashiest).
