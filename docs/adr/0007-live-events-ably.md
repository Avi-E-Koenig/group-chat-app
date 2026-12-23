# 0007. Live events: Ably as a hint channel, scoped tokens, revocation on removal

- **Status:** accepted, 2026-12-20 (Avi: "I approve"). Supersedes [ADR 0004](0004-live-events-postgres-changes.md).
- **Amended by** [ADR 0010](0010-side-threads.md), 2026-12-22: a typing payload may also carry the thread's parent ID.
- **Amended by** the stage 4 spec ([#62](https://github.com/Avi-E-Koenig/group-chat-app/issues/62)), 2026-12-23: a meet-up has no `seq`, so its hint is `{ type: "meetup", channelId, id, rev }`.
- **Amended by** the same spec, 2026-12-23: reading a thread sends a notice of its own (below).
- **Decided by:** Avi chose Ably, the row-lock fix for the token race and invalidation for catch-up (2026-12-20). He accepted the whole design.
- **Drafted by:** Claude Code. **Reviewed by:** GPT ([ADR review](../ai/reviews/2026-12-20-adrs-gpt.md)).
- **Evidence:** the [spike](../spikes/2026-12-20-backend-proof.md), check 2.

## Context

ADR 0004 relied on Supabase Postgres Changes, which checks RLS per event as it's delivered. Ably knows nothing about our database: access is whatever capability the client's token carries. So membership has to be pushed into tokens, and taken back out when it changes.

## Decision

### Events are content-free hints

Postgres is the truth (unchanged from plan v3). An event says only _that_ something changed: `{ type, channelId, id, seq }`. It never carries a message body, names, photo links or mention details. The client fetches the change from Postgres, where RLS applies. A client that receives a hint it shouldn't learns at most that activity happened.

### Channels and who may publish

- `ch:{channelId}`: durable hints. **Only the server publishes** (`@ably/pubsub-server`, API key). Clients may subscribe only, so they can't forge hints.
- `ch:{channelId}:live`: typing. Members may publish here. A typing payload is just the user ID, and clients ignore IDs that aren't members.
- `user:{userId}`: the user's notifications, membership changes and re-auth prompts.
- `club:{clubId}`: presence. See the amendment of 2026-12-23.

### Tokens

- Our `/api/ably/token` endpoint issues tokens to the browser (`@ably/pubsub-device`, `authCallback`). A token's capability lists only the user's current memberships, plus their own `user:` channel. TTL 1 hour, the maximum for revocable keys.
- **Required client settings** (from the spike):
  - the server client uses `queryTime: true`, so token timestamps follow Ably's clock;
  - the browser client sets `disconnectedRetryTimeout` to ~2 s.

  Without both, a removed user loses _every_ channel for ~20 s.

### Losing access: removal, sign-out, session revoked

1. The transaction that deletes the membership (or the session) also inserts a **`realtime_jobs` row**: an outbox.
2. After commit, the server runs the job: **revoke the user's tokens by clientId** first, then publish the hint. A failed job stays in the table and a scheduled sweep retries it. A crash after commit can't leave a removed member with access for the token's remaining hour.
3. The client reconnects with a token that no longer includes the channel. In the spike: cut off in 70–190 ms, with nothing received after the revoke call returned. A re-attach was refused (40160) while another member kept receiving every message.

### Token-issue race: Avi chose (a), the row lock

A token endpoint can read memberships just before a removal commits, and hand out a token _after_ the revocation. That token is newer than the revocation, so it isn't revoked, and it still includes the channel.

- **(a) Claude's recommendation: mint under a row lock.** The endpoint reads the memberships `FOR SHARE` and has the server request the token from Ably (`requestToken`, not a client-exchanged TokenRequest) before committing. A removal must wait for that lock. So any token is either issued before the removal, and covered by its revocation, or issued after it, without the channel. The cost: one Ably round trip while holding a shared row lock.
- **(b) GPT's suggestion: membership-versioned channel names.** For example `ch:{id}:v{n}`, with the version bumped on every removal, so stale tokens point at a dead channel. It's airtight without locks, but every client must track versions, and plan v2 dropped this pattern for its complexity.

### Joining and reconciling

- A new membership needs a new capability: the `user:` hint tells the client to re-authenticate (`auth.authorize()`).
- On reconnect and on focus, the client also **refetches its memberships from Postgres**. It subscribes to new channels, and unsubscribes from and **purges cached data of** channels it lost. A lost join or removal hint is therefore repaired.

### Catch-up for edits, reactions and RSVPs: Avi chose (a), invalidation

`seq > lastSeq` catches up new messages but misses changes to old ones: edits, deletes, reactions, RSVPs and previews. Plan v3 had this gap too.

- **(a) GPT's recommendation, which Claude now shares: invalidation.**
  - Keep `seq` for messages.
  - On reconnect, focus, or a seq gap, refetch every cached window that can change: the open channel, other cached channels, threads, unread counts, meet-ups.
  - Simple, and enough at tens of users.
- **(b) A per-channel change counter `rev`.**
  - Every mutation bumps `rev` and stamps the changed row.
  - Removals stay as tombstones, so deltas include them.
  - Catch-up reads changes and the counter's current value in one snapshot.
  - It detects a missed edit even while connected, but it is a lot more machinery.

## Consequences

- **Removal window:** a removed member can still receive hints for the length of the revoke round trip (~0.1–0.2 s; one hint arrived at +167 ms in the spike). Hints carry no content, so this exposes activity, not data.
- **A hint that's lost after a successful publish is invisible** until the next event, reconnect or focus. Accepted: hints are an optimization, and correctness comes from catch-up.
- Revocation by clientId drops _all_ the user's connections for ~3 s. Catch-up covers the gap.
- Delivery to the right people is now our code: the capability builder, and the outbox jobs for leave, removal, a channel going private, club removal and sign-out. Each gets an integration test against real Ably in CI.

## Amendment, 2026-12-23: presence per club

Presence was on each open channel's `:live` channel, so nobody could see who was around in a club or among their direct messages. Avi chose to be online in all your clubs while the app is open, and to listen only to the one on screen ([#62](https://github.com/Avi-E-Koenig/group-chat-app/issues/62)).

- Each club has a channel, `club:{clubId}`. A token lets members enter and listen, and nobody publish. The browser enters all of its clubs, and asks Ably for the others' comings and goings only in the club on screen.
- What it enters with is `{ away }`, after five minutes without input. With several tabs or devices, being active in one is enough.
- Someone who is gone stays for 15 seconds more, on top of the 15 that Ably waits after a dropped connection, so a reload doesn't show.
- Without a connection the last known state stays.
- **Losing a club queues a revocation**, as losing a channel does. Before, someone who had left every channel first would have kept a token that now shows the club's presence, for up to an hour.
- The token went on allowing presence on `:live` for one release, for tabs opened before it.

## Amendment, 2026-12-23: reading a thread

Reading a thread clears its count on the reader's other devices. The server publishes `{ type: "thread", channelId, threadId, seq }` to their own `user:{userId}` channel, as the event `thread-read`.

It isn't an extra field on the `read` notice, which says how far they have read a channel. A tab still open from before threads would ignore the field and mark the whole channel as read.

A new reply needs nothing new: it has a `seq` of the channel and sends the same hint as any message.
