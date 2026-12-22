# GPT review: starting and joining a club

- **Date:** 2026-12-22 · **Reviewer:** GPT via Codex CLI, read-only, through the watchdog wrapper (50 s).
- **Fixed:** the migration's lock order, the seed finding its club by name alone, the invite lost between the two sign-in forms, a reset reported as done while the old link was still shown, a shared token renewal that could be too old, a channel attaching again after it was closed, and lock tests that could have been fooled by other databases.
- **Moved to #45:** telling a club's other members about changes at once. New channels need the same thing.
- **Not changed:** retrying to load the clubs goes on while the page is open, at most every 30 seconds, because giving up would leave it stale. A refused edit takes slightly longer for a club that exists, but club ids are random, so there is nothing to probe with. The live database has one club, so rewriting that table is instant.

## Review (verbatim)

**Concrete findings, highest risk first**

- **High — migration deadlock.** `drizzle/0008_clubs.sql:2,12` locks conversations then updates club memberships. Token issuance holds those memberships `FOR SHARE` before reading conversations (`drizzle/0005_read_positions.sql:72-80`). Either transaction can be aborted. Acquire membership locks first.
- **High — seed can grant unintended access.** `lib/db/seed.ts:21-24,71-83` identifies the sample club by mutable, nonunique name. Rename it and another matching club can receive all demo accounts and access to its public history. Use a stable ID.
- **Medium — broken signup journey.** `app/(auth)/auth-form.tsx:16,22,105` drops `next` when switching between authentication forms. A new invitee who clicks Create an account lands at `/app` after signup.
- **Medium — false reset confirmation.** `lib/source/clubs.ts:43-45,58-61` swallows refresh failure. `app/chat/club-actions.tsx:78-80` then announces a new link while still displaying the revoked one. Creation can similarly navigate to Nothing Here.
- **Medium — stale members.** `lib/change-clubs.ts:28` announces only to the actor. Other members retain old links, names and counts indefinitely in an active tab. `lib/source/member/live.ts:110-118` doesn't actually listen for window focus either.
- **Medium — permanently failed subscriptions.** `lib/source/member/live.ts:45-65,198-206` shares renewal across concurrent joins. A token requested before the second join commits may omit it. Its retry is exhausted and `follow` retains the failed subscription. Transient renewal failure has the same outcome.
- **Medium — late reattachment.** `lib/source/member/live.ts:59-65,156-177` cleanup removes the listener but cannot cancel an outstanding renewal. It can reattach and enter presence after leaving the channel.
- **Low — migration assumptions.** `drizzle/0008_clubs.sql:5-21,37-41` rejects duplicate owners or invalid legacy text, but silently leaves empty clubs ownerless and clubs without public channels mainless. Preflight existing data.

**Simplifications**

- Return the fresh invite code from reset and update the store immediately. Keep background reconciliation.
- Centralize renewal per connection with a membership generation and cancellation guard.
- Restrict HTTP 409 handling to club entry requests (`lib/source/member/backend.ts:30-38`).
- Replace global `pg_locks` polling with checks targeting the waiting transaction (`lib/db/clubs.db.test.ts:134,146`).

**Questions**

1. **Access — generally sound except seeding.** Session binding, RLS, public-only join and role checks look correct. Unauthorized edit/reset also lock existing clubs before refusal, creating a timing distinction (`0008_clubs.sql:134-149`).
2. **Runtime locks — no clear deadlock.** Club and profile locks serialize limits and resets, and conversation key-share conflicts with send's `FOR UPDATE`. Token issuance can legitimately return an older membership snapshot.
3. **Migration — unsafe under concurrent traffic.** The lock inversion above is concrete. The volatile UUID default also rewrites `clubs` under an exclusive lock (`0008_clubs.sql:1`).
4. **Clients — stale yes, obvious infinite token loop no.** One-shot retries bound attempts but can strand subscriptions. Club refresh retries continue indefinitely after persistent errors, without teardown (`lib/source/clubs.ts:34-45`).
