# 0006. Stack: Next.js on Vercel + Neon + Better Auth + Ably + Neon Object Storage

- **Status:** accepted, 2026-12-20 (Avi: "I approve"). Supersedes [ADR 0002](0002-stack.md).
- **Decided by:** Avi, every component: Neon instead of Supabase, Ably for realtime, Neon Object Storage for files, and Better Auth ("sounds good", 2026-12-20, after GPT agreed with it).
- **Drafted by:** Claude Code. **Reviewed by:** GPT ([options review](../ai/reviews/2026-12-20-backend-options-gpt.md), [ADR review](../ai/reviews/2026-12-20-adrs-gpt.md): "accept 0006"), and the [proving spike](../spikes/2026-12-20-backend-proof.md).

## Context

ADR 0002 chose Supabase. The Supabase free plan allows two active projects, and both are taken by the previous build. Avi won't pay for a demo: "this is not some application that I intend to make any profit from … The strongest candidate is Neon … explore complementing it with other technologies."

Supabase bundled four things, each now replaced separately: database, auth, realtime and storage. The options and their free tiers are in [backend options](../plan/backend-options.md).

## Decision

| Concern  | Choice                                                                 | Why this one                                                                                                                                                          |
| -------- | ---------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Hosting  | Next.js on Vercel (Avi's Pro team)                                     | Unchanged from 0002                                                                                                                                                   |
| Database | **Neon** Postgres 18, Frankfurt, Free plan, via the Vercel integration | A branch per PR fits the CI plan; scale-to-zero; 100 free projects. Avi's Neon org is Vercel-managed, so projects are created through Vercel                          |
| Auth     | **Better Auth** as a library                                           | Users live in our Postgres: real foreign keys, RLS on our own tables, no vendor quota, runs fully offline in CI. Email through the existing Forward Email SMTP sender |
| Realtime | **Ably** Pub/Sub                                                       | GPT's pick over Cloudflare Durable Objects: +4–7 days of work against +8–14. Token revocation removes members live (spike: 70–190 ms)                                 |
| Files    | **Neon Object Storage**                                                | Lives in the Neon project, branches with the database, S3 API (portable). Found while provisioning; [checked before choosing](../plan/provisioning.md)                |
| ORM      | Drizzle                                                                | Typed SQL close to Postgres; runs `transaction()` with the access helper from [ADR 0008](0008-database-access-rls.md)                                                 |

## Consequences

- Four vendors instead of one: Vercel, Neon, Ably, Forward Email. Each has its own keys; Vercel's Neon integration doesn't sync storage keys, which are set per environment by hand.
- More code we own: auth tables and their migrations, the Ably token endpoint, membership-scoped capabilities, revocation on removal.
- Ably bills by monthly active users. Free plan: 500 MAU, 500 concurrent connections, 6M messages/month. Guests never connect to Ably, so they don't count.
- Neon's Free plan suspends compute when idle; the first request after a pause is slower, and nothing needs a keep-alive ping (unlike Supabase's pause after a week).
- Neon Realtime (beta) was considered and not chosen: no RLS support yet, and no typing or presence.
- **Revisit** if Ably's free quota runs out under measured load, or if Neon Object Storage changes terms (the S3 API keeps B2 or R2 a config change away).
