# GPT review: ChatSource and the guest view (#14)

- **Date:** 2026-12-22 · **Reviewer:** GPT via Codex CLI, read-only, through the watchdog wrapper (40 s).
- **Question:** which timings break the channel store, and can private data reach a guest? Line numbers refer to the version GPT read.

Everything was accepted. The timing bugs in the store each have a test that replays GPT's sequence:

- **Private messages could come back after access was lost:** on reopening a channel, through a late send confirmation, or read out by the announcer.
- **An old refusal could cancel news that access was back,** and answers from an earlier visit still counted.
- **Scripted events** went to guests unchecked. They are now filtered by channel and picked field by field, like messages.
- **Announcements** could wait forever in a busy channel, and the same words twice in a row were silent. Failed sends are now read out.
- **Focus** was lost after "Try again", "Delete" and "Jump to latest".

One trade-off: a channel now reloads each time it is opened, instead of showing what was cached while it checks.

## Review (verbatim)

## 1. Concrete bugs and leaks

- **Stale private history:** open → unsubscribe → membership revoked → reopen. Cached messages render before authorization returns (`chat-source.ts:69–75,210–226`).
- **Revocation race:** send → fetch returns `NoAccess` → send resolves. The acknowledgement repopulates cleared state. Pending messages, presence and typing also survive denial (`chat-source.ts:136–140,199–203`).
- **Lost resync:** fetch starts → unsubscribe → access restored → resubscribe → old fetch rejects `NoAccess`. The newer resync is erased, leaving the channel denied indefinitely (`chat-source.ts:136–140,163–168`).
- **Script privacy hole:** put a forbidden-channel message among the first three events → `/api/guest` returns its entire body. The cast bypasses filtering (`guest/data.ts:69`). Conditional leak, current fixtures unverified.
- **Listener leak:** visit → script finishes → navigate away → repeat. Every visit retains a document visibility listener because the disposer is ignored (`guest/backend.ts:72`, `guest/script.ts:40–45`).
- **Announcement after revocation:** incoming message → denial within one second → queued private text is announced anyway (`announcer.tsx:20–39`).
- **Announcement starvation:** continuous updates less than one second apart indefinitely postpone speech. Identical consecutive announcements produce no DOM change (`announcer.tsx:30–37`).

## 2. Missing tests

- Deferred fetch/send promises across unsubscribe, resubscribe, denial and restoration. Assert every intermediate snapshot.
- Strict Mode mount cycles, late failures after teardown, retry cancellation, stale connection callbacks.
- Inject forbidden script events and unexpected fields. Check the entire serialized response (`guest/data.test.ts:70–72`).
- Keyboard focus after retry/delete/jump, repeated announcements, over-limit submission and script disposal.

## 3. Simplifications

- Centralize access invalidation and use a subscription generation to reject stale completions. Reset outstanding request state when invalidating.
- Project and validate scripted events explicitly. Dispose the visibility listener when the queue empties.
- Start one announcement timer per batch. Avoid resetting it on unrelated view changes.

## 4. Open questions

1. **Races:** reducer serialization prevents overlapping fetches (`channel.ts:46–49`). Strict Mode can cause an extra sequential fetch. Late rejection can recreate a cancelled retry timer (`chat-source.ts:142–144,223–224`).
2. **Privacy:** stored history is membership-filtered. Hidden channel IDs are intentionally exposed. Script payloads remain unchecked. No confirmed current-fixture content leak.
3. **Ably:** broadly fits. Require resync after successful attach/reconnect, explicit access-loss events, cancellation-safe async attach and deduplicated presence snapshots. Connection failure alone cannot express revocation.
4. **Accessibility:** retry/delete/jump remove the focused button without restoring focus (`message-list.tsx:123–146`). Send failures lack live feedback. Over-limit submission silently fails, and the counter lacks `aria-invalid` and live error feedback (`composer.tsx:14–16,47–63`).

Read-only review. Tests were not run.
