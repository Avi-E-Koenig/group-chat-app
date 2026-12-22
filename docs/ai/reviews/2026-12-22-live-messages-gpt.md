# GPT review: live messages (#16)

- **Date:** 2026-12-22 · **Reviewer:** GPT via Codex CLI, read-only, through the watchdog wrapper (81 s).
- **Question:** lifecycle bugs in the live connection, and ways content could reach the wrong person. Line numbers refer to the version GPT read.

Accepted:

- **A page could act as someone else.** If another person signed in from a second tab, the first page sent as them. Every request now says who the page belongs to, and the server refuses a mismatch.
- **Live events after access was lost** filled the screen again, and a send confirmed after closing a channel showed up before access was checked. Both have tests.
- **A session that ended** now closes the page on the next send too, not only on the next load.
- The connection indicator starts from the real state, the connection stays open for the full five seconds after the last channel, and a message id must be a string.
- The browser tests now include a signed-in stranger and live delivery after coming back online.

Not changed:

- **The seed finds its club by name.** It now takes the oldest one. It's a command run by hand on a database that starts empty.
- **An idle page with an expired session** keeps its messages on screen until its live token ends, at most seconds later, because the token can't outlive the session.

## Review (verbatim)

## 1. Concrete bugs and risks

- **Cross-account confusion.** A opens chat → another tab signs out and signs in as B → A’s surviving page sends using B’s cookie. The action stores it as B while the source still identifies as A. Bind requests to the expected viewer and reject mismatches. `member-app.tsx:15-17`, `actions.ts:15-18`, `backend.ts:13-30`.
- **Expired session leaves content visible.** Session expires → send returns `null` → UI marks the message failed and retains history until a GET detects expiry. `actions.ts:16`, `backend.ts:28-31`, `chat-source.ts:217-219`.
- **Access loss doesn't stop live events.** Fetch returns 404 → `loseAccess()` clears everything → subsequent presence/typing events repopulate the view while access remains denied. `chat-source.ts:152-159,185-201`.
- **Stale send survives closure.** Send → unsubscribe → send resolves → old acknowledgement reaches freshly reset state because delivery lacks the fetch's visit guard. `chat-source.ts:205-216,242-246`.
- **Incorrect linger.** Close at 0s → reopen at 1s → close at 4s → original timer closes at 5s, only one second after last use. `live.ts:97-98`.
- **Stale connection indicator.** Disconnect → unsubscribe → connection recovers during linger → reopen misses `connected` and retains false. `live.ts:49-57`, `chat-source.ts:183,242-246`.
- **Seed grants unintended access.** Existing unrelated club has sample name → seed selects it → demo users join every public channel. `lib/db/seed.ts:21-23,69-78`.
- **Malformed input.** `clientMsgId: [validUUID]` passes regex coercion and reaches SQL. Require a string. `actions.ts:14-18`.

## 2. Tests missed

- DB contract substitutes live transport entirely. Test Strict Mode, rapid detach/reattach, linger expiry, reconnect presence and listener counts. `backend.db.test.ts:24-49`.
- Stranger test covers anonymous and nonexistent channels, missing authenticated nonmembers of existing channels, forbidden sends and Ably subscriptions. `two-people.spec.ts:83-92`.
- Offline recovery can pass through `window.online` alone. Verify subsequent live delivery and presence after reconnect. `two-people.spec.ts:54-62`.
- Add silent expiry, account replacement, revoked membership during delivery, fatal connection failure and lost acknowledgement after commit.

## 3. Simplifications

- Keep one cancellable linger timer. Explicitly initialize connection state on subscription.
- Return discriminated send failures for signed-out, forbidden and invalid input. Centralize session termination.
- Scope `people` to club membership directly. `clubs.ts:31-33` currently relies entirely on profile RLS.

## 4. Open questions

1. Listener cleanup looks balanced and visit guards protect late presence callbacks. Detach/reattach ordering, closed-client reuse and presence restoration depend on SDK behavior outside the allowed files. Swallowed errors conceal failures.
2. No demonstrated unauthorized message read or forged author through these queries. SQL policies, `send_message`, token capabilities and hint validation remain unverified. Check client-ID collisions across authors because view keys are unscoped. `chat-source.ts:97-109`.
3. GET 401 redirects. Every connection `failed` also redirects, even with a valid session. Revocation timing and recovery cannot be established here. Idle expiry has no independent cutoff. `live.ts:27-41`, `backend.ts:15-18`.
4. Highest priority is authenticated isolation and real transport lifecycle coverage above. Static review only.
