# GPT review: live tokens and revocation (#15)

- **Date:** 2026-12-22 · **Reviewer:** GPT via Codex CLI, read-only, through the watchdog wrapper (40 s).
- **Question:** can someone who signed out keep or regain live access? Line numbers refer to the version GPT read.

Accepted:

- **One failing revocation held up everyone behind it.** A run now skips what failed and carries on.
- **A token request and leaving a club could deadlock.** Both now lock clubs first.
- **A token could outlive its session by the time it took to ask for it.** It now ends ten seconds early, measured by the database's clock.
- **Sign-out answers after the revocation,** not before it.
- An id that would match every channel is refused, Ably calls have a time limit, and the tests check that the right query is the one waiting.

Not changed:

- **A crash between signing out and revoking** leaves the token alive until the next token request or sweep, 30 minutes at most. A message's content still can't be read: that needs a session.
- **Signing out on one device reconnects the others.** Revocation is per person, and they get a new token within seconds.
- **CI uses the project's Ably key.** Only this repository's own branches can read it. A separate Ably app for tests would be better, and is Avi's call because it's a new account resource.

## Review (verbatim)

**1. Bugs and security holes**

- **High — delayed revocation.** Sign out → session deletion commits → function dies before `after` runs → no further traffic → existing token survives until the next sweep, potentially 30 minutes. `app/api/auth/[...all]/route.ts:8-10`, `vercel.json:12`.
- **High — unrelated failure blocks sign-out.** Ann’s revocation is queued → Ben signs out → worker attempts Ann first → Ably rejects it → worker exits without revoking Ben. `lib/realtime/server/revocations.ts:14-28`.
- **Expiry overrun.** Session has 5s left → calculate TTL → mint takes 2s before issuance → token can survive session expiry by 2s. Clock skew compounds this. `lib/realtime/server/token.ts:27-29`, `lib/realtime/server/ably.ts:8-13`.
- **Collateral revocation.** Sign out on device A → device B renews before the worker runs → revocation by `clientId` invalidates B’s fresh token too. A retry after successful revocation but failed DB commit repeats this. `lib/realtime/server/ably.ts:15-17`, `revocations.ts:21-27`.
- **Conditional capability injection.** If conversation IDs permit `*`, membership in `*` produces `ch:*`. The listed files establish no ID constraint. `lib/realtime/contracts/channels.ts:2-4,14-17`.

**2. Tests miss**

- Actual HTTP sign-out, `after` execution, cron authentication, worker crashes and replaying the original bearer token. `ably.live.test.ts:79-94` deletes directly and manually drains.
- Slow issuance near expiry, clock skew, multiple sessions, successful remote revocation followed by transaction rollback.
- `outbox.db.test.ts:79-81` accepts any waiting lock in the database. Assert the specific remover is blocked by the mint transaction.
- `outbox.db.test.ts:116-121` actually demonstrates the unrelated-job delay. Assert Ben succeeds during the first run.

**3. Simplifications**

- Keep mint under lock. Bound Ably request duration and retries, and reject returned tokens whose expiry exceeds session expiry.
- Prioritize the signing-out user’s job, then drain the backlog separately. Keep the intentional 30-minute recovery sweep.
- Use a dedicated test-only Ably app/key and a protected CI environment.

**4. Open questions**

1. **Yes, retains access** through the failure sequences above. No demonstrated remint after committed deletion through that session. `drizzle/0004_live_access.sql:7-12`.
2. **Slow Ably** holds pooled connections and blocks session deletion and membership removal. Concurrent mints amplify this. Worker failures leave jobs retryable, with at-least-once remote effects. `token.ts:21-29`, `revocations.ts:15-27`.
3. **Yes, same-repository PRs** can modify executed test code and read the secret. Fork PRs skip the step. `.github/workflows/ci.yml:79-85`.
4. **Possible deadlock.** Mint locks conversation membership → leave locks club membership → each requests the other row. Establish one explicit lock order. Sign-out alone shows no cycle. `drizzle/0004_live_access.sql:7-20`. `send_message` and leave implementations are outside the allowed files, so their actual ordering remains unverified.
