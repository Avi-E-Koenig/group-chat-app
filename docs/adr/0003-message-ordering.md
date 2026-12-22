# 0003. Message ordering: a per-channel sequence

- **Status:** accepted, 2026-12-20
- **Decided by:** Avi (chose the recommended option). **Drafted by:** Claude Code. **Reviewed by:** GPT, rounds 1–2, which agreed.

## Context

The spec suggests a (timestamp, id) cursor, catching up from "a little before" it, because a message can commit after a later-timestamped one.

## Decision

- Each channel gets a gapless `seq`, allocated inside the send transaction under a per-channel lock, after the idempotency check. Clients catch up with `seq > lastContiguous`, and a gap triggers a refetch.
- History pages back by `seq` too (amended 2026-12-22, below). Timestamps are `timestamptz(3)`, the millisecond precision JavaScript sees.
- The guest store derives its order from the sample data's timestamps.

## Why

A seq allocated at commit under the lock has no late-commit window, so catch-up is exact rather than a guessed overlap. That correctness is the interview signal this project is built around.

## Consequences

- Deleted messages keep their seq as tombstones.
- Duplicate sends must be rejected before allocation, or the seq gets gaps.

## Amendment, 2026-12-22: history by seq

Avi chose it when stage 2 started. This ADR first said that history pages back by (createdAt, id). Two messages sent in the same millisecond can sort differently by id than by seq, so mixing the two orders could skip a message where one page meets the next. With one gapless order, a page is complete or visibly isn't.
