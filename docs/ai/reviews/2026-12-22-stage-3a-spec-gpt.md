# GPT review: the stage 3a spec

- **Date:** 2026-12-22 · **Reviewer:** GPT via Codex CLI, read-only, through the watchdog wrapper.
- **Reviewed:** a draft of [#42](https://github.com/Avi-E-Koenig/group-chat-app/issues/42). The findings went into the approved version.
- **The Ably limit** was measured afterwards: a real token for 150 channels attached to all of them (152 with the personal and live ones) in about half a second, and a hint on the last one arrived. The cap is 150 channels per person.

## Review (verbatim)

### Concrete gaps

- `lib/db/schema.ts:66–83` — No creator or main-channel identity. Specify migration/backfill, creator departure, and whether rejoining restores deletion rights.
- `drizzle/0001_access.sql:73–83` — Club departure deletes memberships without checking for empty private channels. Cover removal, club departure and concurrent last-member exits.
- `lib/db/schema.ts:50–63` — No exactly-one-owner invariant. Define whether admins can remove owners or peers **from channels**, independently of club removal.
- `drizzle/0001_access.sql:56–58`, `drizzle/0004_live_access.sql:15–26` — Specify consistent lock ordering across membership changes, sends, token issuance and cascading deletes. Transaction-local authorization alone is insufficient.
- `lib/db/schema.ts:86–103` — Concurrent channel addition and club removal could leave a stale membership that reactivates on rejoin. Serialize both against club membership.
- `lib/db/schema.ts:147–169` — Notifications survive membership deletion. Specify removal or visibility filtering, including rejoin and message tombstones.
- `lib/db/schema.ts:55,72,91,111` — Capture all affected user IDs before cascading deletion. Enqueue one durable revocation per affected user.
- `lib/realtime/server/revocations.ts:4–15` — One run handles 50 successes and stops after three failures. A 200-member deletion cannot guarantee revocation within seconds without continued draining.
- `lib/source/member/live.ts:157–175`, `lib/realtime/server/ably.ts:20–23` — No membership-change notice or explicit reauthorization. Specify join, removal, role-change and missed-event reconciliation across tabs.
- `lib/db/clubs.ts:36–38`, `drizzle/0001_access.sql:40–46` — Profiles span shared clubs. Determine former-member attribution from membership in the specific club, even when another club is shared.
- `lib/db/clubs.ts:56` — Unjoined public channels omit topic and member count.
- `lib/db/schema.ts:118` — Specify ID-based channel mentions and viewer-specific resolution. Persisting private names in public message text defeats redaction.
- A shared 50-channel quota reveals hidden channel occupancy through creation failures. Define the accepted disclosure or separate quotas.
- Define the zero-club and zero-joined-channel landing states, including direct URLs after removal.

### Answers

1. **Requirements:** §3 misses explicit deletion confirmation, locks everywhere, member counts and private-only `@` suggestions (`core-requirements.md:55–66`). §15 member lists with roles and presence need explicit inclusion or deferral.
2. **Highest risks:** Concurrent add/removal, orphaned private channels, stale notifications, lost creator authority and bulk revocation delays.
3. **Ticket order:** Ticket 3 cannot ship independently if revocation and cache purging wait for ticket 4. Move that infrastructure into ticket 3, and membership reauthorization into ticket 2. Include invite reset in ticket 2.
4. **Ably:** The limits do not establish a safe bound. Ten owned clubs × 50 channels means 1,001 capability entries, roughly 69 KB serialized, and potentially 502 simultaneous attachments (`outbox.db.test.ts:35–45`, `live.ts:95–98,166–175`). Joined clubs are unbounded. Cap aggregate memberships or redesign subscriptions. Exact provider ceilings are unverified because the permitted files omit them.
