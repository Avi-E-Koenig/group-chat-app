# GPT review: clearer settings errors

- **Date:** 2026-12-22 · **Reviewer:** GPT via Codex CLI, read-only, through the watchdog wrapper (20 s).
- **Not changed:** settings made only of spaces pass the checks. These values are generated, so nobody types them.

## Review (verbatim)

### Bugs

- `lib/auth/settings.ts:13,21` — Whitespace-only URLs pass validation, as does a secret containing 32 spaces.
- `app/api/cron/revocations/route.ts:7` — A whitespace-only `CRON_SECRET` passes the presence check, so the smoke test can pass despite an unusable secret.

### Questions

1. No regression expected with the stated configuration, provided preview secrets are at least 32 characters and `VERCEL_ENV` is `preview`.
2. No values appear in the new errors or logs. Downstream library errors are outside the reviewed files.
3. Yes. Existing coverage and password gating remain intact. The new check runs independently after production deployments (`.github/workflows/ci.yml:202–211`).
