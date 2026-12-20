# 0003. Message ordering: per-channel sequence for catch-up, (createdAt, id) for history

- **Status:** accepted, 2026-12-20
- **Decided by:** Avi (chose the recommended option). **Drafted by:** Claude Code. **Reviewed by:** GPT, rounds 1–2, which agreed.

## Context

The spec suggests a (timestamp, id) cursor, catching up from "a little before" it, because a message can commit after a later-timestamped one.

## Decision

- Each channel gets a gapless `seq`, allocated inside the send transaction under a per-channel lock, after the idempotency check. Clients catch up with `seq > lastContiguous`, and a gap triggers a refetch.
- History pages back with a (createdAt, id) cursor. Timestamps are `timestamptz(3)`, the millisecond precision JavaScript sees.
- The guest store derives its order from the sample data's timestamps.

## Why

A seq allocated at commit under the lock has no late-commit window, so catch-up is exact rather than a guessed overlap. That correctness is the interview signal this project is built around.

## Consequences

- Deleted messages keep their seq as tombstones.
- Duplicate sends must be rejected before allocation, or the seq gets gaps.
