# GPT review: unread counts and read positions (#33)

- **Date:** 2026-12-22 · **Reviewer:** GPT via Codex CLI, read-only, through the watchdog wrapper (50 s).
- **Question:** leaks of read positions, migration safety, and counts that come back or reads that get lost. Line numbers refer to the version GPT read.

Accepted:

- **A count could come back.** An answer from before a partial read restored the old number. It is now capped by what can still be unread, and asked for again.
- **A failed read** is retried with growing pauses instead of waiting for the next event.
- **Marking as read waited for the live token**, which is issued just when a page opens. The token now locks memberships against deletion only, and a test covers it.
- **An unsent message at the bottom** no longer decides whether the newest message was seen.
- **Losing access** drops the channel's count at once.
- Paging without a first page no longer counts unread messages.

Not changed:

- **A lost notice to other devices** is a delay, like every lost hint: they clear at their next look.
- **The limit of 200 is a distance in messages, not a count of unread ones**, because it limits how much loads at once. The button still leads to the line.
- **Deleted messages in the open channel's count:** nothing can be deleted yet. It belongs to #35.
- **The migration locks one small table** for a moment.

Fixing the first point introduced a loop when the server never agrees about a position. The tests caught it: it asks once more, then accepts the answer.

## Review (verbatim)

### Bugs and risks

- **Resurrected counts.** `lib/source/unread.ts:39,68–71,103–106` — a snapshot taken before reading through 10, with latest 11, can restore all 11 unread. The read notice skips reload if cached latest was 10. Reject stale counts and refetch.
- **Lost reads.** `lib/source/unread.ts:85–93,109` — a failed POST has no scheduled retry. A newer read queued during that failure also stalls until another event. Add bounded backoff.
- **Lost cross-device clear.** `lib/realtime/server/index.ts:41–46` — failed publication is swallowed. Retrying the POST cannot repair it because unchanged positions produce no notice (`app/api/channels/[id]/read/route.ts:22–23`). Recovery depends on resync.
- **False read.** `app/chat/message-list.tsx:59,83–87`, `lib/source/chat-source.ts:164–174,368–374` — visibility checks the last rendered row, potentially a pending/failed send, while advancing the committed cursor. Check the newest committed row’s actual intersection.
- **Deleted messages count locally.** `lib/db/messages.ts:10–17,56–61`, `lib/source/chat-source.ts:149–150` — deleted rows lack a deletion marker and count toward open-channel unread, unlike SQL (`drizzle/0005_read_positions.sql:31`).
- **Wrong 200 threshold.** `lib/domain/chat.ts:45–48` — 201 intervening messages with only one unread still opens at newest. Sequence distance includes own and deleted messages.
- **Revocation leaves stale badges.** `lib/source/chat-source.ts:257–264`, `lib/source/unread.ts:68–71` — losing channel access clears messages but leaves the independent count until a successful refresh.
- **Migration blocking.** `drizzle/0005_read_positions.sql:1–3` — ALTER plus full backfill can hold an exclusive table lock through migration commit. Probably acceptable at this scale.

### Simplifications

- `lib/source/unread.ts:101–110` — refetch the coalesced full snapshot on every read notice. Keep optimistic clearing and remove the fragile latest-sequence shortcut.
- `lib/db/messages.ts:52,73` — use a membership/latest lookup for incremental and older pages. Neither needs an unread count.
- `lib/source/member/live.ts:59–78` — keep reference counting. Delete zero-count entries and test rapid stop/re-follow.

### Open decisions

1. **Yes for privacy, conditional for rollout.** `drizzle/0005_read_positions.sql:18–20,35–38`, `lib/realtime/contracts/channels.ts:13–18` — grants, membership predicates and personal capabilities look sound. Old explicit-column queries survive. `SELECT *` breaks. The permitted files cannot establish compatibility for every old caller.
2. **No evident deadlock, real wait.** `drizzle/0004_live_access.sql:19–25`, `drizzle/0005_read_positions.sql:46–50`, `lib/realtime/server/ably.ts:10–13` — `FOR SHARE` conflicts with the update during network I/O. Use `FOR KEY SHARE OF m` if membership identity is immutable, preserving delete protection.
3. **Fix count and save races before shipping.** `lib/source/unread.ts:65–93,101–110` — reconcile stale snapshots and retry writes. `lib/source/member/live.ts:63–77` protects overlapping followers, but asynchronous detach followed immediately by subscribe deserves a lifecycle test.
