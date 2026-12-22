# GPT review: channels

- **Date:** 2026-12-22 · **Reviewer:** GPT via Codex CLI, read-only, through the watchdog wrapper.
- **Fixed:** the migration could deadlock with someone creating or joining a club (it now takes both tables at once, or lets go and tries again), a page that was on its way could bring messages back after access was lost, a refused send or edit left the old history on screen when the notice had been lost, and a lost channel kept trying to save its read position.
- **Goes into #46:** leaving a club has to lock its channels before the memberships are deleted, or a mention sent at that moment leaves a notification behind. Nothing removes anyone from a club yet.
- **Not changed:**
  - Access through the database ends with the commit, and the live connection a moment later, as ADR 0007 says. Until then Ably only carries notices without content, plus who is online and typing. A failed revocation is tried again.
  - Asking about a channel by mentioning it needs its id. Those are random, so only someone who was in it, or saw it mentioned, can learn that it still exists.
  - Someone who created 20 channels can notice that one of those they left is gone. They know of it already.
  - Whoever adds a person can learn that the person is in 150 channels. Without a reason, the refusal would look like a fault.
  - If Ably rejects a whole batch, the run stops and the next one starts with jobs that failed less often. Everyone in a batch has an id of the same form, so one bad one is unlikely.

## Review (verbatim)

## Findings, most severe first

- **High — Live access survives removal.** `lib/change-clubs.ts:29–34`, `lib/realtime/server/token.ts:7,29–31`. Removal commits and returns success before revocation starts. A removed client can keep receiving hints, presence and typing until Ably revokes its token, potentially an hour if revocation fails.
- **High — Club removal can leave notifications behind.** `drizzle/0001_access.sql:74–83`, `drizzle/0007_edit_delete.sql:12–22,33–48`, `drizzle/0009_channels.sql:21–25`. An uncommitted send inserts a mention, club removal deletes memberships and misses the invisible notification, then the send commits. The club lock alone doesn't serialize sends. #46 must lock affected conversations first.
- **High — Migration deadlock with existing writers.** `drizzle/0009_channels.sql:2–5`, `drizzle/0008_clubs.sql:76–79,115–124`. Old create/join holds a conversations table lock, migration locks conversation_members, old writer needs membership INSERT, migration needs conflicting conversations DDL. PostgreSQL aborts one transaction.
- **Medium — Private-channel existence oracle.** `lib/db/channels.ts:37–45`, `drizzle/0009_channels.sql:233–239`, `lib/db/messages.ts:74`. Send arbitrary `<#candidate>` tokens and inspect the immediate response. This extends the accepted mention disclosure to deliberate probing, including previously known IDs.
- **Medium — Creator quota reveals subsequent deletion.** `drizzle/0009_channels.sql:118–121`. Create 20 channels, leave one private channel with others inside, retry creation. The refusal disappearing reveals when that hidden channel disappears.
- **Medium — Lost access doesn't invalidate pending reads.** `lib/source/chat-source.ts:251–263,336–344,365–370`. Home removes a channel while a page is in flight. `loseAccess()` leaves `visit` unchanged, so a late success can repopulate messages before unsubscribe. A resync also clears `noAccess` before confirmation.
- **Medium — Refused sends preserve stale content.** `lib/source/member/backend.ts:29`, `lib/source/chat-source.ts:402–410,419–425`. Removal followed by a missed clubs notice and a send/edit 404 produces only a failed send/false result. Cached history remains until another refresh.
- **Medium — Batch-wide failure stalls unrelated revocations.** `lib/realtime/server/revocations.ts:27–40`. One target causing a request-level rejection fails all 100 and stops the run, even if later batches are valid.
- **Low — Removed-channel metadata persists.** `lib/source/unread.ts:111–129,172–176`, `lib/source/clubs.ts:40,104–112`. Drop leaves read positions, retry timers and author/channel lookup keys behind. A refused read save can retry indefinitely.

## Numbered answers

1. **Yes**, as above. `tell` stays server-side and private audiences are scoped correctly, but pre-authorization locking also exposes contention timing (`0009:94–96`). Capacity refusals reveal another person's global saturation (`0009:190–192`).
2. The add-after-channel argument holds for the listed runtime functions. Token issuance locks membership rows, not conversation rows. Club membership removal needs explicit conversation serialization. I found no separate cascade cycle.
3. **Unsafe under concurrent writes**, as above. Existing duplicate public names or invalid lengths also abort `0009:4–6`. The old single-job SQL API remains compatible (`0004_live_access.sql:33–49`).
4. **Bounded**, with ten batches, skipped failures and locked rows. Per-target failures are isolated, request-level failures aren't. No guaranteed retry schedule is established by the listed files.
5. **Yes.** Besides the races above, rapid removal/re-add can produce identical Home snapshots (`lib/source/clubs.ts:49–55`), skipping recovery. Pending send success is correctly guarded against resurrection (`chat-source.ts:403–407`).

Static review only, restricted to the brief and listed files.
