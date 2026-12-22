# GPT review: database access rules (#11)

- **Date:** 2026-12-22 · **Reviewer:** GPT via Codex CLI, read-only, through the watchdog wrapper (40 s).
- **Question:** can the app role read or change something it shouldn't, and is sending free of races? Line numbers refer to the version GPT read.

Accepted:

- **One database function for sending.** A member could move a channel's counter by hand. The app now has no write access to messages or counters at all.
- **Rejoining a club gave old private channels back.** Ending a club membership now ends the conversation memberships inside it.
- **Removal during a send** is decided under the lock, with a test that holds the lock while the sender is removed.
- **The retry key and its lookup had different scopes.** Both are now per conversation.
- **Test setup** refuses any server that isn't local, and can't leave its lock behind.
- More tests: connections reused after a rollback, rejoining, and sending with no user set.

Not changed:

- **Injected SQL could set another user.** True, and inherent to this pattern. ADR 0008 now says so; the defence is that values only travel as parameters.
- **The (createdAt, id) index** stays: stage 2 pages history with it (ADR 0003).

## Review (verbatim)

**1. Concrete holes and bugs**

- **Critical — identity is forgeable.** `lib/db/with-user.ts:17`, `drizzle/0001_access.sql:18–20`. Arbitrary SQL inside `runAs` can overwrite the transaction’s user setting. Every membership check then trusts the substituted identity. ADR 0008 protects against omitted filters, not SQL injection.
- **High — counter integrity is unenforced.** `drizzle/0001_access.sql:69–71,84–94`. `access.db.test.ts:131–133` already demonstrates a member independently advancing `last_seq` to 99. The next legitimate send gets 100. Direct inserts also bypass sequencing and body validation.
- **Rejoining restores stale private access.** `drizzle/0001_access.sql:31–38`. Remove Ben’s club membership, retain conversation memberships, re-add Ben to the club. His previous private channels and DMs become readable again. Decide whether that's intended before implementing leave.
- **Retry key scope mismatch.** `drizzle/0000_tables.sql:48`, `lib/db/messages.ts:44–56`. Ann sends UUID X to `open`, then X to `secret`. Lookup misses, insert raises `23505`. Transaction rollback preserves the counter.
- **Revocation race.** `lib/db/messages.ts:59–65`. Remove membership after INSERT but before `stored()`. Under READ COMMITTED the final SELECT can return nothing, and `row!` returns `undefined` at runtime.
- **Test harness can reset real credentials.** `lib/db/testing.ts:6–8,30`, `lib/db/migrate.ts:11–12`. Point `TEST_DATABASE_URL` at a shared cluster and run setup. Both cluster-wide roles acquire the known test password.
- **Migration failure leaks advisory lock.** `lib/db/testing.ts:27–31`. Throw during `migrate()` and the admin connection remains open holding lock 42.

**2. Missing tests**

- `access.db.test.ts:55–60` checks one backend five times. Exercise connection reuse after both commit and rollback, with alternating users.
- Add unset-user writes, removal followed by writes, rejoin, direct counter/sequence corruption, and effective inherited privileges.
- `messages.db.test.ts:21–59` misses cross-conversation UUID reuse, concurrent revocation, and mismatched author on duplicate lookup.
- Test concurrent pagination and sends under `SNAPSHOT`. Run Neon integration separately with isolated roles as ADR 0008:32–38 requires.

**3. Simplifications**

- Replace the post-insert lookup with `INSERT … RETURNING` (`messages.ts:61–65`).
- Derive author from `access.me()` and remove the redundant caller-supplied identity.
- If gaplessness is a database invariant, expose one narrowly granted send function and revoke independent counter updates and message inserts.
- Drop the unused chronological index (`0000_tables.sql:79`) unless another planned query needs it.

**4. Open questions**

1. **Yes.** Arbitrary SQL defeats the trusted identity setting and independently permits sequence corruption.
2. **No obvious SECURITY DEFINER defect.** Qualified relations, empty search paths and revoked PUBLIC execution look sound. Validate pre-existing role privileges during migration.
3. **Normal single-send transactions serialize correctly.** No inherent gaps or deadlock found. Multiple conversations locked in opposite orders can deadlock. Revocation remains a race.
4. **Main coverage gaps** are identity trust, effective privileges, membership transitions, and concurrent revocation.

Static review only. No files modified or tests executed.
