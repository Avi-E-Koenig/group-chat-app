# GPT review: sign-in (#12)

- **Date:** 2026-12-22 · **Reviewer:** GPT via Codex CLI, read-only, through the watchdog wrapper (50 s).
- **Question:** can a session outlive its sign-out, and can the limits be bypassed? Line numbers refer to the version GPT read.

Accepted, each with a test:

- **Sign-out could lie.** If ending the session failed, Better Auth still answered "signed out" and a copied cookie kept working. It now fails visibly and keeps the cookie, so trying again works.
- **Sessions last a fixed 30 days.** Pages can't set cookies, so extending the session there left the cookie behind.
- **Blank names** are refused on the server, and **changing the name through Better Auth** is switched off, because the profile holds the name people see.
- **Previews** also trust their branch address, and a missing address is an error instead of `https://undefined`.
- The error message is announced once, by moving focus to it.

Carried into the live-token work (#15): a session that simply expires deletes nothing, so a live token must never outlast its session.

Not changed:

- **Sign-up reveals that an email has an account.** Hiding that needs email verification, and stage 1 has no email provider. The per-address limit slows down guessing.
- **Signing out on one device briefly reconnects the others.** Revocation is per person; the other devices still have a session and get a new token.

## Review (verbatim)

**1. Concrete findings**  
Better Auth citations below are relative to `node_modules/better-auth/dist/`.

- **High — false logout.** Sign in → revocation trigger fails → DELETE rolls back → Better Auth catches the error, clears the cookie and returns 200 → a copied cookie remains valid. `api/routes/sign-out.mjs:49–54,93`, `app/app/sign-out.tsx:11–15`.
- **High — silent expiry.** Sign in → leave without another request → session expires → no DELETE, hence no revocation job. `drizzle/0003_auth_access.sql:25`, `api/routes/session.mjs:156–163`. Bound live-token lifetime to session expiry.
- **Medium — refresh mismatch.** Visit `/app` after refresh becomes due → Better Auth extends DB expiry and emits Set-Cookie → server component discards that header → browser cookie expires earlier. `lib/auth/index.ts:29`, `api/routes/session.mjs:201–213`.
- **Medium — account enumeration.** Register an existing email → 422 versus 200 for a new address. Generic sign-in errors don’t prevent this. `api/routes/sign-up.mjs:155,192–210`. Explicitly accept this tradeoff while retaining automatic sign-in.
- **Medium — profile divergence.** Sign up → authenticated `/update-user` changes name → `/app` still displays the original profile name. `api/routes/update-user.mjs:54–64`, `drizzle/0003_auth_access.sql:14`, `app/app/page.tsx:24–29`.
- **Low — blank names.** Enter spaces → native `required` passes → trim produces `""` → Better Auth accepts the string unless downstream constraints reject it. `app/(auth)/auth-form.tsx:45,78`, `api/routes/sign-up.mjs:16`.

**2. Tests missing**

- Force revocation INSERT failure and replay the original cookie. Test expired sessions, refresh across cookie expiry, two simultaneous sessions, bulk revocation and user deletion.
- Test concurrent rate-limit requests, window reset, missing IP, duplicate registration, server-side name validation and HTTPS cookie flags.
- `e2e/account.spec.ts:5–10` skips deployment and supplies artificial IPs. It cannot establish Vercel header behavior.
- Test closed registration, 429, offline submission, repeated errors and browser Back after logout.

**3. Simplifications**

- Share password policy through a dependency-free module. Remove the unused alternative disabled-registration error code. `lib/auth/create.ts:6`, `app/(auth)/auth-form.tsx:10,31`.
- Disable unused account mutation endpoints until their profile semantics are defined.

**4. Open questions**

1. Refresh updates correctly produce no job. Each deleted session queues a profile-wide job, potentially disconnecting other devices. Better Auth deletes sessions before users (`db/internal-adapter.mjs:301–309`). Job survival depends on profile/job FKs absent from the allowed files.
2. Database increments are conditional and concurrency-aware (`api/rate-limiter/index.mjs:142–171`). Missing IP shares a bucket. No demonstrated Vercel bypass, but header sanitization cannot be verified from these files. Rotating source IPs remains effective.
3. Production needs an explicit canonical `BETTER_AUTH_URL`. Preview fallback covers the deployment hostname only. Branch aliases can fail origin checks, and both variables missing yields `https://undefined`. Validate configuration and explicitly trust intended aliases. `lib/auth/index.ts:13–17`.
4. Focusable pending submit and autocomplete are good. Focusing `role="alert"` risks duplicate announcements. Associate field-specific errors with their inputs and test with a screen reader. `app/(auth)/auth-form.tsx:60–70,84–96`. Field internals were outside scope.
