# GPT's review of the limits for Ably's free plan (2026-12-24)

- **Reviewer:** GPT via the Codex CLI, read-only. **Asked by:** Claude Code.
- **Question:** the monthly limits that change on 1 January 2027, and one email a month before they are reached ([ADR 0014](../../adr/0014-live-user-limit.md)).

## What was done with it

Nothing was changed. Claude checked each finding:

| #   | Finding                                                      | Answer                                                                                                                               |
| --- | ------------------------------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------ |
| 1   | An old version, or a request across midnight, uses old stops | Left: the new version is out a week before, and January's count starts at 6. Hundreds of people would have to connect in that moment |
| 2   | An email can go out twice if the commit fails after it       | Left on purpose: twice is better than never                                                                                          |
| 3   | No warning when the number is passed after the last run      | Left: that is the last half hour of the month, and then the count starts again                                                       |
| 4   | A sign-up check across midnight uses December's number       | Left, as the first                                                                                                                   |

## The review (verbatim)

Reviewed commit `3e60171a`, ignoring uncommitted changes.

- **High — `lib/realtime/server/token.ts:28`, `drizzle/0024_live_users.sql:37`** — The database trusts the caller’s limit. An old deployment still serving requests in January can admit 980 users, exceeding the 500-person plan. A request spanning midnight can also apply December’s limit to January’s count.
- **Medium — `lib/auth/warning.ts:19–21`** — SMTP delivery happens before the transaction commits. If SMTP accepts the email but the database commit fails, the next run sends a duplicate. Slow delivery also blocks concurrent warning runs.
- **Medium — `lib/auth/warning.ts:12–17`** — Crossing the threshold after the final scheduled run of the month (23:30 UTC) produces no warning. The next run checks only the new month.
- **Low — `lib/auth/room.ts:8`** — A signup check started before midnight but executed in January can compare January’s count against December’s 900-person threshold instead of 400.

No grant or backward-compatible migration issues found. Concurrent warning runs deduplicate correctly when delivery and commit succeed. Revocations run before email delivery.
