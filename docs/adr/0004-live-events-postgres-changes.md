# 0004. Live events: Postgres Changes for durable events, Broadcast/Presence for ephemeral ones

- **Status:** superseded by [ADR 0007](0007-live-events-ably.md) (proposed, 2026-12-20), with the move off Supabase. Accepted 2026-12-20; superseded plan v2's "Broadcast from the database".
- **Decided by:** Avi (chose the recommended option). **Drafted by:** Claude Code. **Proposed by:** GPT, in the [stack review](../ai/reviews/2026-12-20-stack-gpt.md).

## Context

Plan v2 sent durable events (messages, reactions, RSVPs, previews) with database Broadcast on private topics. Supabase checks Broadcast access only when a client subscribes, and keeps it until the client's token refreshes. A removed member, or a hostile client, could keep receiving a channel's messages until then. v2 worked around this with membership-versioned topic names.

## Decision

- Durable events go through **Postgres Changes**. Realtime evaluates the table's RLS for each subscriber as each event is delivered, so access follows live membership.
- Deletes aren't RLS-filtered in Postgres Changes, so rows are soft-deleted.
- Ephemeral signals stay on Broadcast/Presence over private topics: typing, and presence scoped to the active club.

## Why

Privacy is the challenge's hardest rule. Per-event checks close the revocation gap at its source, without versioned topics. Postgres Changes scales worse (one RLS check per subscriber per event), but at tens of users that doesn't matter.

## Consequences

- Payloads are table rows, so event tables hold nothing a channel member shouldn't see. They're parsed by the zod contracts on the client.
- Neither transport guarantees delivery, so the catch-up handshake from the database still applies ([ADR 0003](0003-message-ordering.md)).
- This reverses GPT's round-1 advice ("not Postgres Changes"). Claude checked the privacy argument against the spec and Supabase's docs before recommending it.
- Remaining leak window: a removed member's stale tabs may still see typing and presence until the token refreshes; never content.
