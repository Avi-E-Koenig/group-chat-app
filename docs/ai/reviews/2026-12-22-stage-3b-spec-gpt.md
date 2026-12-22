# GPT review: the stage 3b spec (#52)

- **Date:** 2026-12-22 · **Reviewer:** GPT via Codex CLI, read-only, through the watchdog wrapper.
- **Question:** privacy and account takeover, locks, wrong claims, missing decisions, and what can be built in parallel. Line numbers refer to the draft GPT read.

Accepted, all in the spec before Avi approved it:

- **Account pre-hijacking.** A stranger could register your address with their password, and your click would switch it on. The password is now chosen through the emailed link.
- **Confirming on a plain GET** by going around the page with the button. Those routes stay off.
- **Limits on direct messages**, so nobody can fill up someone else's list, and closed ones don't count.
- **Late retries** never land in a newer conversation with the same person.
- **"Former member"** follows the conversation's membership, not whether the profile can still be read.
- **Email budgets** per flow, so sign-ups can't use up what resets need.
- Also: closing a conversation in the open page, the order of the list, and how the sender gets tested before sign-up opens.

## Review (verbatim)

## 1. Findings, highest severity first

- **Critical — account pre-hijacking.** A stranger registers my address with their password. My confirmation enables their login immediately. Require the mailbox holder to set the password during activation. `spec3b.md:37–40`
- **Critical — confirmation bypass.** A button page protects against scanners only if the underlying verification GET cannot confirm directly. The catch-all forwards every GET to Better Auth. `app/api/auth/[...all]/route.ts:4`
- **High — reset atomicity is asserted without evidence.** The allowed files contain neither Better Auth configuration nor the session-deletion trigger. Verify transaction boundaries, concurrent sign-in, single-use reset tokens and invalidation of outstanding links. `lib/auth/index.ts:12–16`, `spec3b.md:80`
- **High — DM capacity denial of service.** Members can consume another person's 150 slots. Closed DMs permanently consume slots, and repeated leave/rejoin cycles compound this. Define an escape mechanism. `drizzle/0009_channels.sql:44–47`, `spec3b.md:22–26`
- **High — stale retries can resurrect a conversation.** Deduplication is conversation-scoped. A delayed first-send retry after removal and rejoining can create a fresh DM containing old text. Bind retries to membership generations. `lib/db/schema.ts:172–173`, `drizzle/0007_edit_delete.sql:39–43`
- **High — former-member identity.** Profile RLS still exposes someone sharing another club or rejoining. Resolve former status from DM membership even when their profile remains available, including message authors and cards. `drizzle/0001_access.sql:40–45,106–107`, `lib/db/clubs.ts:59–61`
- **High — email enumeration and exhaustion.** Deferring SMTP alone leaves account-dependent database timing. Resends and existing-account emails can consume the reset reserve. Specify atomic quotas, normalized keys and which flows share each budget. `spec3b.md:36–43`
- **Medium — subscription claim is wrong.** `readClubs` excludes DMs, but `watch.follow` uses unread-query rows independently. Audit both paths and their refresh ordering. `lib/db/clubs.ts:56`, `lib/source/unread.ts:91–93,148–150`
- **Medium — closure changes no conversation ID.** The remaining participant's cache reconciliation short-circuits when IDs match. Explicitly disable composing, retries, editing and typing on closure. `lib/source/chat-source.ts:130–143,532–543`
- **Medium — activity ordering lacks data.** Conversation sequence numbers are local, and creation time cannot order subsequent activity. Specify latest-message timestamps, deletion behavior and stable ties. `lib/db/schema.ts:101–103`, `lib/source/unread.ts:7–12`
- **Medium — rollout is circular.** Live sign-up testing precedes enabling sign-up, and previews lack a sender. Specify a production test override or controlled opening. `spec3b.md:43,107,114`

## 2. Numbered questions

1. **Privacy/auth.** Fix pre-hijacking and direct verification routes first. Reject self-DMs, validate both memberships before capacity disclosures, and restrict invite return URLs to local destinations.
2. **Locks.** Use club `FOR NO KEY UPDATE`, ordered profiles `FOR NO KEY UPDATE`, then conversation `FOR UPDATE`. Find existing pairs before capacity checks. Both exits serialize and the last triggers cleanup. `drizzle/0010_roles.sql:7–13,26–37`, `drizzle/0009_channels.sql:35–42,198–207`
3. **Wrong claims.** Subscription sourcing is incorrect. Reset atomicity, endpoint restrictions, trigger behavior and existing test coverage are unverified from the permitted files. Revocation within seconds assumes successful delivery. `docs/adr/0007-live-events-ably.md:37–39`
4. **Missing decisions.** Specify first-send optimistic routing, closed-DM identification and capacity, activity ordering, DM mention double-counting, profile propagation, and reset-link invalidation. `lib/source/chat-source.ts:49,116`, `docs/adr/0011-notifications.md:15–19`
5. **Parallelism.** Conditional yes. Agree on profile fields, settings routing, auth fixtures and migration ownership first. Tickets 2 and 3 share the people model and refresh behavior. Serialize migration generation and integration checks. `lib/db/clubs.ts:59–61`, `lib/source/clubs.ts:43–46`, `spec3b.md:88–98`

## 3. Questions for Avi

1. **No restoration.** Preserve the departure boundary and explicitly distinguish old closed conversations from new ones.
2. **Yes, visually.** Count each unread DM once and preserve ADR 0011's separate mute and Activity semantics.
3. **Yes.** Generated avatars fit the existing `avatarSeed` field and defer storage complexity. `lib/db/schema.ts:39`
4. **Yes.** Publish privacy information before collecting public registrations, including retention and deletion contact details.
5. **No blanket confirmation.** Explicitly allowlist controlled demo, smoke-test and independently verified accounts. Reviewing an address alone proves no ownership.
