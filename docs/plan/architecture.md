# Architecture and delivery plan

> **Status:** v5. Stack, transport, database access, storage, the three design challenges and scope are decided by Avi (see [ADRs](../adr/)).
> **Authors:** drafted by Claude Code, red-teamed by GPT (Codex CLI), decided by Avi.
> This plan is expected to change. Each revision gets a line below and a PR, so the history shows how it moved.

## Revisions

- **v0** (2026-12-20): Claude's first draft from Avi's brief (focus: sockets/events, code quality, a faster split CI/CD).
- **v1** (2026-12-20): GPT review folded in; see [the review and what was accepted](../ai/reviews/2026-12-20-architecture-gpt.md).
- **v2** (2026-12-20): read against the challenge's starter spec (`spec/technical-requirements.md`, `spec/milestones.md`). Added the guest data layer, the spec's revocation, preview and keep-alive rules, and delivery by FM's seven stages. Link previews are Core, so they're no longer optional. A second GPT round checked v2 against the spec ([review](../ai/reviews/2026-12-20-plan-v2-gpt.md)).
- **v3** (2026-12-20): Avi's decisions recorded. Stack confirmed after GPT's independent pick ([review](../ai/reviews/2026-12-20-stack-gpt.md)). Durable events move from database Broadcast to **Postgres Changes**, so access is re-checked per event and topic versioning is dropped. Ordering and preview-image choices settled.
- **v4** (2026-12-20): off Supabase, whose free plan had no project slot left. The new stack is Neon, Better Auth, Ably and Neon Object Storage, explored in the [options](backend-options.md), proven by the [spike](../spikes/2026-12-20-backend-proof.md) and accepted as [ADRs 0006–0009](../adr/). Diagrams added for the system, the send and catch-up paths, removal, uploads and CI.
- **v5** (2026-12-22): the full grilling. The three design challenges, roles, UI stack, differentiator and submission point are decided ([ADRs 0010–0013](../adr/)). A GPT round checked the result ([review](../ai/reviews/2026-12-22-grilling-gpt.md)): thread replies share the channel's seq, stage 1 gains the outbox and the DM and private-channel policies, and stage 3 splits in two.

## Goal

- Guru product challenge, full-stack portfolio demo: a reviewer sees live chat working within 60 s (guest URL with the live script; two member accounts for cross-window).
- Interview signal this time: getting real-time right (ordering, missed messages, reconnects, no duplicate sends, live revocation), not just CRUD.

## System ([ADR 0006](../adr/0006-stack-neon-ably.md))

Next.js on Vercel is the only code we run. Everything private goes through it, and Ably only ever carries content-free hints.

```mermaid
flowchart LR
  accTitle: System overview
  accDescr: Next.js on Vercel is the only code we run; everything private goes through it, and Ably only carries content-free hints.

  subgraph browser["Browser"]
    member["Member UI<br>MemberSource"]:::client
    guest["Guest UI<br>GuestSource, local store"]:::client
  end

  subgraph vercel["Vercel: Next.js"]
    tokenApi["/api/ably/token"]:::server
    actions["Server actions<br>withUser transaction"]:::server
    guestApi["Guest-data route<br>private channels stubbed"]:::server
  end

  ably(["Ably<br>hints, typing, presence"]):::vendor

  subgraph neon["Neon, Frankfurt"]
    pg[("Postgres<br>RLS on every app table")]:::store
    bucket[("Object Storage<br>private bucket")]:::store
  end

  mail(["Forward Email SMTP"]):::vendor

  member <-. "subscribe: hints" .-> ably
  member -- "token request" --> tokenApi
  member -- "reads and writes" --> actions
  member -- "presigned PUT and GET" --> bucket
  guest -- "sample data + script, once" --> guestApi
  tokenApi -- "requestToken" --> ably
  tokenApi --> pg
  actions -- "publish after commit" --> ably
  actions --> pg
  actions -- "auth email" --> mail

  classDef client fill:#bfdbfe,stroke:#1d4ed8,color:#1f2937
  classDef server fill:#a7f3d0,stroke:#047857,color:#1f2937
  classDef vendor fill:#ddd6fe,stroke:#6d28d9,color:#1f2937
  classDef store fill:#fde68a,stroke:#b45309,color:#1f2937
```

- **Hosting:** Next.js App Router on Vercel (Avi's Pro team). Vercel Functions support WebSockets, but the spec warns against hosting a chat's connections there (instances don't share memory), so Ably is the socket layer. GPT agreed our own WebSocket server is unneeded at this scale.
- **Database:** Neon Postgres 18 in Frankfurt, created through Vercel's Neon integration (Avi's Neon org is Vercel-managed). Drizzle for schema and migrations. Neon resumes a suspended compute on the next request, so no keep-alive ping is needed (Supabase paused after a week).
- **Auth:** Better Auth as a library. Users live in our Postgres. Email goes through the Forward Email SMTP sender already set up for the previous project.
- **Realtime:** Ably Pub/Sub. The server uses `@ably/pubsub-server`, browsers `@ably/pubsub-device`. The classic `ably` package is refused on this account, which bills per monthly active user.
- **Files:** Neon Object Storage, one private bucket per environment ([ADR 0009](../adr/0009-photo-storage.md)).
- **Free tiers (checked 2026-12-20):**
  - Ably: 500 monthly active users, 500 concurrent connections, 6M messages/month.
  - Neon: 5 GB of files per project, and 5 GB a month of egress shared by Postgres and storage.

  Guests never connect to Ably or Neon (they run locally), so sign-up abuse is the remaining cost risk.

## Database access ([ADR 0008](../adr/0008-database-access-rls.md))

- Every app query runs inside `withUser(userId, tx => …)`. It opens a transaction on Neon's WebSocket Pool and first runs `set_config('app.user_id', $1, true)`. The setting dies at commit, so the next request on the same pooled connection starts clean.
- RLS policies read `nullif(current_setting('app.user_id', true), '')`, so a query with no user matches nothing.
- Roles:
  - `owner` runs migrations only;
  - `auth` (Better Auth) touches only its own tables;
  - `app` is a non-owner role without BYPASSRLS, and serves the app. It reads users through a profile table keyed by the auth user ID, never the auth tables.
- Cron routes use their own code path with narrow grants, behind a secret.
- A CI check rejects the session form (`set_config(…, false)`, `SET app.`, `SET SESSION`). In the spike, one session-level setting leaked another user's rows into 192 of 200 unscoped queries, across drivers.

## Real-time model: "Postgres decides, sockets only nudge" ([ADR 0007](../adr/0007-live-events-ably.md))

### Sending

A send is one locked, idempotent transaction; the hint goes out only after it commits, and other clients fetch the message itself through RLS.

```mermaid
sequenceDiagram
  accTitle: Sending a message
  accDescr: A send is one locked, idempotent transaction; the hint goes out only after it commits, and other clients fetch the message itself through RLS.

  participant sender as Sender
  participant action as Server action
  participant pg as Postgres
  participant ably as Ably
  participant other as Other member

  sender->>action: send(channelId, clientMsgId, body)
  action->>pg: withUser: BEGIN + set_config(app.user_id, true)
  action->>pg: lock channel row, check clientMsgId
  action->>pg: insert message, seq = 18
  action->>pg: COMMIT
  action-->>sender: row (seq 18)
  action->>ably: publish ch:42 { type, channelId, id, seq }
  ably-->>other: hint
  other->>action: fetch seq > 17
  action->>pg: withUser: SELECT under RLS
  action-->>other: message 18
```

- Writes run in `withUser`. Sending, editing and deleting messages are ordinary requests with a time limit rather than server actions (changed 2026-12-22): Next.js runs a page's actions one at a time, so on a dead connection one stuck send would hold up every later one. The user's identity comes from the Better Auth session, never from the client.
- **No duplicate sends:**
  1. The send, one database function, takes the channel lock first.
  2. It checks unique `(channel, sender, client_msg_id)`.
  3. Only then does it allocate the seq.

  Concurrent retries are serialized, and a retry returns the original row, so seq stays gapless.

- Sending and failed states live only on the client: reconnect with backoff, a visible connection state, and a failed message offering retry or discard.
- **Ordering** ([ADR 0003](../adr/0003-message-ordering.md)): each channel has a gapless seq from a locked counter row, and deletes leave tombstones.
  - **Differs from the spec**, which suggests a (timestamp, id) cursor with a catch-up from a little before it, because a message can commit after a later-timestamped one. A seq allocated at commit under the lock has no such window.
  - Timestamps are `timestamptz(3)`, JavaScript's precision.
  - History pages back by seq as well, so there is only one order.
- **Hints are content-free:** `{ type, channelId, id, seq }`, never bodies, names, photo links or mention details. They're published from the server only, after commit, on `ch:{channelId}`; clients can only subscribe there.
- **Ephemeral state:**
  - Typing goes on `ch:{channelId}:live`, where members may publish.
  - A typing payload is the user ID, plus the parent message's ID inside a thread. It's debounced and expires on its own, and clients ignore IDs that aren't members.
  - Presence goes on `club:{clubId}`: they are in all of their clubs, and listen to the one on screen.
- **Subscriptions:**
  - every channel the user belongs to (hints drive unread counts for background channels);
  - `user:{userId}` for events meant for one person: a read on another device, being added to a channel, a new DM, notifications;
  - the `:live` channel of the active conversation only.

### Catching up

On every (re)connect the client buffers live hints while it fetches from Postgres, then drains the buffer, so nothing falls between the two.

```mermaid
sequenceDiagram
  accTitle: Catch-up handshake
  accDescr: On every reconnect the client buffers live hints while it fetches from Postgres, then drains the buffer, so nothing falls between the two.

  participant client as Client
  participant ably as Ably
  participant server as Server action

  client->>ably: subscribe ch:42
  ably-->>client: attached
  Note over client: buffer hints from here
  client->>server: memberships, then messages seq > 17
  server-->>client: rows 18..21 (RLS)
  Note over client: merge, dedupe by id
  Note over client: drain buffer, refetch on a gap
  Note over client: purge lost channels, invalidate views
```

- Subscribe → wait for attached → buffer hints → fetch from the database → merge and dedupe → drain the buffer. Repeat on every reconnect.
- The contiguous cursor only advances without gaps: if 103 arrives before 102, it stays at 101 and refetches.
- **Edits, deletes, reactions, RSVPs and previews** are caught up by **invalidation** (Avi's choice): on reconnect, on focus and on a detected gap, every cached view that can change is refetched. That covers the open channel, other cached channels, threads, unread counts and meet-ups. Never on a timer: the spec forbids polling.
- Trade-off: a lost _last_ hint, with no later event to reveal the gap, waits for the next focus or reconnect.
- On reconnect and focus the client also refetches its memberships. It subscribes to new channels, and unsubscribes from and purges the cache of channels it lost.
- **Thread replies share the channel's seq** ([ADR 0010](../adr/0010-side-threads.md)). The client consumes every seq, then splits channel messages from replies, so replies never look like gaps.
- **Unread:** a per-member `last_read_seq` that only moves forward (GREATEST), and only when the message was actually seen. The count is of eligible rows after it: own messages, thread replies and tombstones don't count. Threads have their own read position per participant. Notifications are rows keyed by (recipient, event), separate from read position.

### Losing access

Removal, leaving and sign-out go through an outbox, and the server revokes the user's Ably tokens before it publishes anything about the change.

```mermaid
sequenceDiagram
  accTitle: Removing a member
  accDescr: Removal goes through an outbox, and the server revokes the user's Ably tokens before it publishes anything about the change.

  participant admin as Admin
  participant action as Server
  participant pg as Postgres
  participant ably as Ably
  participant removed as Removed member

  admin->>action: remove(member)
  action->>pg: withUser: delete membership + realtime_jobs row, COMMIT
  action->>ably: revokeTokens(clientId)
  rect rgba(220, 38, 38, 0.18)
    Note over ably,removed: removal window ≈ 0.2 s, no content
    ably-->>removed: disconnected (40141)
  end
  action->>ably: publish removal hint
  removed->>action: new token
  Note over action: memberships FOR SHARE,<br>requestToken before COMMIT
  action-->>removed: capability without ch:42
  removed-xably: attach ch:42 refused (40160)
```

- **Tokens:** `/api/ably/token` lists only current memberships plus the user's `user:` channel, with a 1-hour TTL.
  - It reads the memberships `FOR SHARE` and requests the token from Ably before committing (Avi's choice). So a token is either issued before a removal and covered by its revocation, or issued after it without the channel.
  - The server client uses `queryTime: true`, and the browser client sets `disconnectedRetryTimeout` to ~2 s. Without both, a removed user loses every channel for ~20 s (found in the spike).
- **Outbox:** leaving, removal, a channel going private, club removal, sign-out and session revocation all insert a `realtime_jobs` row in the same transaction. After commit the server revokes, then publishes. A failed job is retried by a cron sweep, so a crash can't leave a removed member with access.
- **Joining:** a `user:` hint tells the client to re-authenticate (`auth.authorize()`), which picks up the new capability.

### Link previews (Core #12, following the spec's checklist)

- A Node.js route, never edge. http/https on standard ports only.
- **Address checks:**
  - Every DNS answer is checked with `ipaddr.js` ≥ 2.4 (unmapped first; `::/96` refused by hand).
  - A host that is already an IP literal is checked too, brackets stripped.
  - The connection goes to the checked address: Node's own `http` and `https` with a custom `lookup`, answering `all: true` with an array ([ADR 0005](../adr/0005-preview-images-copied.md) says why not undici).
- **Limits:**
  - at most 3 redirects, each followed manually and re-checked;
  - a 5 s total deadline and a 1 MB cap;
  - 2xx `text/html` only.
- **What's read:** og:title, description, image (+ width/height) and site_name, falling back to `<title>` and meta description. Entities are decoded, relative image URLs are resolved against the final URL, and only https images are kept.
- **Caching:** results are cached for 30 days by a hash of the URL, failures for an hour. Each account may have 30 links an hour looked up, and a cached one counts too.
- **Timing:** the message is sent first. The preview is fetched in `after()` and arrives as a follow-up hint.
- **Images:** preview images are copied to our bucket ([ADR 0005](../adr/0005-preview-images-copied.md)) by our server, checked as an image, capped at 1 MB, and kept for 90 days with the message's card.

### Photos ([ADR 0009](../adr/0009-photo-storage.md))

A photo is uploaded to a staging key, copied to a key only the server writes, and checked there, so a replayed upload can never replace a validated photo.

```mermaid
sequenceDiagram
  accTitle: Uploading a photo
  accDescr: A photo is uploaded to a staging key, copied to a key only the server writes, and checked there, so a replayed upload can never replace a validated photo.

  participant browser as Browser
  participant action as Server action
  participant bucket as Object Storage

  browser->>action: intent(channelId, type, size)
  Note over action: membership, type, size, daily quota
  action-->>browser: presigned PUT incoming/{uploadId}
  browser->>bucket: PUT, signed length + content-type
  bucket-->>browser: progress events, 200
  browser->>action: confirm(uploadId)
  action->>bucket: copy to c/{channelId}/{uuid}
  action->>bucket: read the copy: size, type, dimensions, location
  action->>bucket: delete staging
  action-->>browser: attachment id
```

- Resized in the browser (2048 px), uploaded straight to the bucket with `XMLHttpRequest` for a progress bar (Vercel caps request bodies at 4.5 MB).
- **Intent:** an `uploads` row binds uploader, channel and staging key. Only JPEG, PNG, WebP and GIF, at most 10 MB, within a per-user daily quota.
- The signature covers the length **and** the content type. Without that, the spike stored an HTML file through a JPEG link.
- **Confirm:** rechecks membership, copies on the server, then checks the copy.
- **Reads:** through an authorized attachment row. A 60-second signed GET after a membership check, with the stored content type forced and `Cache-Control: private, no-store`. The client asks again when it expires.
- **Sweeps:** every 30 minutes, uploads older than an hour and photos not sent within a day are deleted, and failed deletions are repeated.

### Threads, navigation, notifications and roles

- **Threads** ([ADR 0010](../adr/0010-side-threads.md)): side threads with a live summary on the parent. Only participants get unread marks.
- **Channel list:** the club's main channel first (each club stores which one that is), then the others A–Z, then DMs by latest activity. An "Unread" filter covers big clubs. Rows don't move while messages arrive, except DMs.
- **Club switcher:** crest, next meet-up, unread dot and mention count.
- **Phones:** one screen at a time (clubs and channels, conversation, thread), each a real URL. Back shows what's unread elsewhere in the club.
- **Ctrl/Cmd+K:** one dialog that jumps to clubs, channels and people, with message search results below.
- **Notifications** ([ADR 0011](../adr/0011-notifications.md)): three levels per channel, club mute, quiet hours and an Activity list. Every read re-checks access to the source.
- **Roles** ([ADR 0012](../adr/0012-roles-and-access.md)): owner, admin and member, limited to access and moderation.
- **Sign-up abuse:** a per-IP sign-up limit, email verification from stage 3, per-user message and upload quotas, and an app-wide switch that closes sign-up. Guest mode keeps working when it's closed.

### Other features

- **Meet-ups:** stored as a local wall time plus an IANA time zone, so "tonight" and the countdown are right for a member who is travelling.
- **Search:** Postgres full-text search under RLS, so it can't return messages the user can't see.
- **Mentions of a private channel** render per viewer: non-members see a locked "private channel". Its name never leaks through search, Activity, mentions or unread counts, and losing access also purges cached copies that show it.

## Guest data layer (from the spec; shapes the whole client)

The UI talks to one `ChatSource` interface; members get the server, guests a local store that never touches the database, and private channels are stubbed before they leave the server.

```mermaid
flowchart TD
  accTitle: Two data sources behind one interface
  accDescr: The UI talks to one ChatSource interface; members get the server, guests a local store that never touches the database, and private channels are stubbed before they leave the server.

  ui["UI components and hooks"]:::client --> source{{"ChatSource"}}:::client
  source --> memberSrc["MemberSource<br>server actions + Ably"]:::client
  source --> guestSrc["GuestSource<br>in-browser store"]:::client
  memberSrc --> pg[("Postgres, RLS")]:::store
  guestApi["Guest-data route<br>stubs to { id, isPrivate: true }"]:::server -- "data + script, via the same store action" --> guestSrc
  samples[("data/sample-clubs.json")]:::store --> guestApi
  script[("data/guest-script.json")]:::store --> guestApi
  guestSrc -- "never" --x pg

  classDef client fill:#bfdbfe,stroke:#1d4ed8,color:#1f2937
  classDef server fill:#a7f3d0,stroke:#047857,color:#1f2937
  classDef store fill:#fde68a,stroke:#b45309,color:#1f2937
```

- Guests never touch the database, storage or Ably. They run on an **in-browser store** seeded from `data/sample-clubs.json`. Everything they do is lost on reload.
- The UI talks to one **`ChatSource` interface** with two implementations: `MemberSource` (server actions + Ably) and `GuestSource` (local store). It's built in stage 1, because adding a second source later is the expensive way round.
- Search, history, threads and unread counts run on the local store for guests, ordered by the sample data's timestamps ([ADR 0003](../adr/0003-message-ordering.md)). Photos use object URLs. Previews come from the sample data, and a link a guest posts stays plain.
- Guests get mute, quiet hours and Activity from the local store too, and a reload resets them. Thread read positions come from the rebased timestamps.
- The guest script (`data/guest-script.json`) plays through **the same store action** as real hints, so it renders, counts and announces exactly like them. It pauses in a hidden tab.
- Channels the guest isn't in (Back Row's #committee) are stripped to nameless stubs **on the server**, by the route that serves the guest data. They never reach the browser.
- No session, no data: the API **and the database** (RLS fails closed) return nothing and change nothing, except sign-up, sign-in, reset, the guest-data route, and cron routes (behind a secret).
- **One source of truth:** the local store. Guest writes and scripted events both update it before notifying the UI, so nothing a refetch does can erase a scripted message.
- Member and guest caches are keyed by identity and source. Leaving guest mode clears subscriptions, timers, cache and object URLs.
- **The script:**
  - plays once per visit, timed by visible elapsed time;
  - keeps simultaneous and thread-scoped typing;
  - rebases times on arrival (`createdAt`, `editedAt`, `startsAt`, `lastReadAt`, `clearAt`).
- **Filtered out**, since we aren't building agents: agent members, their messages, the questions people ask them, their DMs and script events (incl. the 62 s and 74 s ones). Thread replies stay out of channels and counts until threads ship (stage 4).
- **The stub** is exactly `{ id, isPrivate: true }`. Tests check the route response, the JS bundle and the server-rendered data, and that `m_0173` renders a locked "private channel". Raw fixtures are never imported by client code.

## Structure

- **UI:** Tailwind v4 on the starter tokens, with unstyled Radix primitives ([ADR 0013](../adr/0013-ui-stack.md)).
- **Client state:** TanStack Query is the only server-state cache. Our own pure reconcile reducer and subscription lifecycle feed it.
- **Folders:**
  - `lib/domain`: pure logic;
  - `lib/realtime/{contracts,ably,subscriptions,reconcile}`;
  - `lib/source/{member,guest}`: the `ChatSource` implementations;
  - `lib/db`: Drizzle schema and `withUser`;
  - `lib/storage`: presign, confirm, copy;
  - `app/`: feature folders;
  - `drizzle/`: migrations, seed, policy tests.
- Ably, Neon and storage adapters stay separate from the pure logic and from the React hooks.

## Testing

Vitest for unit, contract and database tests; Playwright for end-to-end.

- **Unit/property tests:** the reducer must settle on server order under shuffled, duplicated and dropped hints, including a dropped last hint (converging on the next focus or reconnect).
- **DB tests** run as the `app` role against a throwaway Postgres 18, with `pnpm db:check` for what only Neon's pooler can show:
  - reads and writes (`WITH CHECK`) on every table, and membership policies that reference each other;
  - "no user set → zero rows";
  - DMs, private channels, unauthorized joins, concurrent duplicate sends, membership removal;
  - the Better Auth adapter's real grants under the `auth` role.
- **Realtime tests** against real Ably:
  - the capability builder;
  - each revocation trigger: a removed member is cut off and refused on re-attach, while a member who stays keeps receiving (the spike's check 2, kept as a test);
  - the outbox retry.
- **E2E:** two browser contexts watching each other; drop the socket, catch up after reconnect, retry a send. Plus the spec's own checks (`spec/before-you-submit.md`): privacy probes as a non-member, `http://localhost` staying a plain link, guest mode in a private window.
- **Contract tests:** the same suite runs against both `ChatSource` implementations, with declared capability differences (previews, uploads, persistence, connectivity), so guest and member behaviour can't drift. It includes badges on inactive clubs, background-channel counts and no scroll stealing.
- Note: guest mode is local per tab, so cross-tab messaging is demonstrated with two member accounts, not two guest tabs.

## CI/CD: target app PR 3–5 min (was 6–19), release 3–6 min (was 8–10)

A 10-second classifier sends each PR only to the jobs its files need, and one aggregate check is the only required status, so skipped jobs can't hide failures.

```mermaid
flowchart LR
  accTitle: PR pipeline
  accDescr: A 10-second classifier sends each PR only to the jobs its files need, and one aggregate check is the only required status, so skipped jobs can't hide failures.

  pr(["Pull request"]):::client --> classify["changes classifier<br>10 s"]:::server
  classify -- "any code" --> static["static: lint, types, unit<br>60 to 90 s"]:::server
  classify -- "db, auth, contracts" --> db["db: migrations, RLS<br>throwaway Postgres 18, 1 min"]:::server
  classify -- "app code" --> e2e["Chromium critical flows<br>3 to 5 min"]:::server
  static --> gate{{"required: all-checks<br>fails on any unexpected skip"}}:::danger
  db --> gate
  e2e --> gate

  classDef client fill:#bfdbfe,stroke:#1d4ed8,color:#1f2937
  classDef server fill:#a7f3d0,stroke:#047857,color:#1f2937
  classDef danger fill:#fecaca,stroke:#b91c1c,color:#1f2937
```

- **The classifier routes each PR to path-filtered parallel jobs:**
  - static (lint, types, unit): 60–90 s, on any code change (a docs-only PR runs only the aggregate check);
  - db (migrations, RLS policy tests): 2–3 min, only on db, auth or contract changes. It runs on a throwaway Postgres 18 container, so it needs no secret;
  - Chromium critical flows: 3–5 min, with realtime kept on.
- **One required aggregate check** (an `always()` job). It fails on any unexpected skip, failure or cancel, so path filters can't skip required checks. The CI check against the session-form `set_config` lives in the static job.
- A docs-only PR takes under 30 s. All three engines and the full e2e suite run nightly or on demand, not on every PR.
- **On main:**
  - The production build and the staging migration + smoke run in parallel.
  - A serialized production gate then runs migrate → deploy → smoke, in 1–2 min.
  - Migrations run as `owner`; the app connects as `app`.
- **Deploys:** `vercel pull` + `vercel build --prod`, then `deploy --prebuilt --prod` of the same output. The Git integration is for previews only.
- **Preview deployments** also get a Neon branch created from the seed branch, never from production. Copy-on-write would hand them production's private rows and photos.
- **Secrets:** each environment has its own Neon storage credential and Ably key, and Vercel's Neon integration doesn't sync the storage variables. Both are set by hand per environment.
- **Schema changes are expand/contract:** expand before the code that depends on it, contract in a later release. Stale commits are blocked from deploying.

## Delivery: FM's seven stages, each done on the live URL

One spec with GitHub issues per stage, written just before the stage starts. PRs are small, GPT reviews the risky ones (auth, RLS, realtime, storage), and Avi merges each one. For stage 1 he let Claude merge under those same conditions, and checks the live demo at the end.

### Stage 1: walking skeleton

- Scaffold (pnpm, Tailwind v4, Radix), deploy, Better Auth sign-in, and the three database roles with `withUser`.
- **The CI skeleton**, so every later ticket gets fast CI from day one.
- **Members-only events from day one** (spec): the token endpoint with membership-scoped capabilities.
- **The `realtime_jobs` outbox with sign-out revocation.** Without it, a signed-out user's live token could last up to an hour.
- **DM and private-channel tables, policies and tests, without UI.** ADR 0008 requires these tests, including removal, in stage 1.
- The spike's non-expiring storage credential replaced by one per environment; latency measured from Vercel's Frankfurt region.
- One club with two channels seeded from the sample data (author profiles without logins, two test accounts, fresh invite codes).
- Live messages between two accounts over Ably, with basic presence and typing.
- **Both data sources**, and a guest URL playing the first three script events.

### Stage 2: messaging that holds up

- Optimistic and failed sends, reconnect with catch-up, pagination, unread across devices.
- Edit and delete, and mention notifications recorded.

### Stage 3: clubs, channels and privacy

- **3a:** clubs, channels, privacy, roles, and revocation on every way of losing access.
- **3b:** DMs, profiles, password reset with email verification, the navigation design challenge, and the jump part of Ctrl/Cmd+K.

### Stage 4: the club comes alive

- Meet-ups and RSVP, reactions, full presence, and threads. Thread and meet-up notifications recorded.

### Stage 5: photos, previews, search

- Photos, link previews, message search in the Ctrl/Cmd+K dialog, the Activity list and the notification controls.

### Stage 6: guest mode, landing page, submission

- Guest mode polish, landing page, and a performance pass: Lighthouse and the interaction targets gated on both deployed URLs (landing and guest).
- The README finished and `before-you-submit.md` passing, then **the submission to Frontend Mentor**.

### Stage 7: the differentiator

- Multi-user end-to-end tests (#4), completing what the earlier stages started. It lands as an update to the submission.

Every stage works at 375 px, is keyboard-checked against `guidance/accessibility.md`, and works as a guest.

## Decisions

- Stack: Next.js on Vercel + Neon + Better Auth + Ably + Neon Object Storage ([ADR 0006](../adr/0006-stack-neon-ably.md), supersedes [0002](../adr/0002-stack.md)).
- Ordering: a per-channel seq, for catch-up and history ([ADR 0003](../adr/0003-message-ordering.md)).
- Live events: content-free Ably hints, scoped tokens minted under a row lock, revocation through an outbox, catch-up by invalidation ([ADR 0007](../adr/0007-live-events-ably.md), supersedes [0004](../adr/0004-live-events-postgres-changes.md)).
- Database access: `withUser` with a transaction-local user, three roles, a CI check against the session form ([ADR 0008](../adr/0008-database-access-rls.md)).
- Photos: staged upload, server copy, check of the copy, 60 s signed reads ([ADR 0009](../adr/0009-photo-storage.md)).
- Preview images: copied to our storage with the same address checks and a 1 MB cap ([ADR 0005](../adr/0005-preview-images-copied.md)).
- Threads: side threads, shared channel seq, participants-only unread ([ADR 0010](../adr/0010-side-threads.md)).
- Notifications: three levels, club mute, quiet hours, Activity list ([ADR 0011](../adr/0011-notifications.md)).
- Roles: the access part of #15 ([ADR 0012](../adr/0012-roles-and-access.md)). Edit and delete (#17) are the only other Stretch feature.
- UI: Tailwind v4 + Radix ([ADR 0013](../adr/0013-ui-stack.md)).
- Differentiator: #4, multi-user end-to-end tests. No agents.
- Submission: after stage 6.
