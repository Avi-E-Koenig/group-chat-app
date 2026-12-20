# Backend options without Supabase (exploration, 2026-12-20)

> **Status:** exploration, not a decision. Drafted by Claude Code from official docs and search results (checked 2026-12-20; secondary sources are marked). Red-teamed by GPT. Avi decides.

## Why we're looking

Supabase's free plan allows 2 active projects per owner, and both are in use. Avi: "Even if I upgrade to the next tier, I don't really get the value for money … The purpose of this project is a demo project to show off my skill and hopefully land a contract or a job." So: **Neon for Postgres, plus free-tier services for what Supabase bundled**, each chosen on merit.

## What Supabase gave us, and the replacements

### Database: Neon (strongest candidate)

- **Free:** 100 projects, 10 branches each, 1 GB per project, 100 CU-hours per project per month, 5 GB egress ([plans](https://neon.com/docs/introduction/plans)).
- **Scale to zero after 5 min idle**, resuming on connect. Never paused for good, so no keep-alive ping is needed.
- **Branches:** a database branch per PR or preview, a real win for CI and parallel agents.
- **RLS is plain Postgres,** so the security story survives. The server sets the user per transaction (`set_config('app.user_id', …)`) and policies read it. The app connects as a non-owner role, so RLS applies.

### Auth

| Option                                 | Free tier                                                                                                        | For us                                                                          | Against                                                                                       |
| -------------------------------------- | ---------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------- |
| **Better Auth** (library, self-hosted) | Free, open source; users live in **our** Postgres                                                                | No vendor quota; FKs straight to `users`; email via our SMTP; fully local in CI | We own the auth tables and their migrations                                                   |
| Auth.js / NextAuth                     | Free                                                                                                             | Known name                                                                      | Now maintained under Better Auth; v5 still beta after ~3 years (secondary sources)            |
| Clerk                                  | 50,000 monthly retained users per app ([changelog](https://clerk.com/changelog/2026-02-05-new-plans-more-value)) | Polished hosted UI, fast setup                                                  | Users live in Clerk: webhooks to mirror them, plus JWT wiring for RLS; harder to test offline |
| Auth0                                  | 25,000 MAU; a custom domain needs a card on file ([pricing](https://auth0.com/pricing))                          | Enterprise name recognition                                                     | Heaviest integration; same mirroring problem                                                  |
| Neon Auth (managed Better Auth)        | Bundled with Neon                                                                                                | One vendor                                                                      | Less control; Data API-centric                                                                |

**Lean: Better Auth as a library.** Same features as the hosted options for this app, zero quotas, and testable locally.

### Realtime: the real decision

| Option                                                                            | Free tier                                                                                                                                                                                                 | Privacy / revocation                                                                                                                | Local dev + CI                                         | Signal                                           |
| --------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------ | ------------------------------------------------ |
| **Cloudflare Durable Objects** (our own WebSocket server, one object per channel) | Workers Free: 100k requests/day, WebSocket messages billed 20:1, hibernation stops duration billing, 5 GB storage, no card ([limits](https://developers.cloudflare.com/durable-objects/platform/limits/)) | **We own the socket.** Membership is checked on connect, and the server can kick a removed member immediately. Strongest guarantee. | Local emulator (wrangler/miniflare)                    | Highest: real-time infrastructure, written by us |
| Ably                                                                              | 6M messages/month, 200 connections, 200 channels (one page says 500) ([free](https://ably.com/docs/pricing/free))                                                                                         | Capability tokens stay valid until expiry, so events must carry no content and clients fetch through checked queries                | No emulator: needs a fake adapter plus some live tests | Good: managed pub/sub done right                 |
| Pusher Channels                                                                   | 200k messages/day, 100 connections (secondary sources)                                                                                                                                                    | As Ably (private-channel auth on subscribe)                                                                                         | No emulator                                            | Medium                                           |
| Socket.IO on Render                                                               | 750 h/month, sleeps after 15 min with a ~1 min cold start                                                                                                                                                 | We own the socket                                                                                                                   | Easy                                                   | High, but a sleeping server is a dead demo       |

### File storage (photos)

| Option                                             | Free tier                                                                                                                            | Notes                                                                                                                                                                                                                                   |
| -------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------ | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **Neon Object Storage** (added after provisioning) | 5 GB per project on Free, egress shares the project's 5 GB/month ([plans](https://neon.com/docs/introduction/plans#object-storage))  | S3 API with presigned PUT/GET, private buckets. Lives in the Neon project we already have, and files branch with the database (copy-on-write), so every PR preview gets its own files. **Chosen**, see [provisioning](provisioning.md). |
| **Backblaze B2**                                   | 10 GB, no card; egress free up to 3× stored ([pricing](https://www.backblaze.com/cloud-storage/pricing))                             | S3 API: presigned upload URLs, private bucket, reads we sign after a membership check, exactly as the spec describes. Portable skill.                                                                                                   |
| Vercel Blob                                        | 1 GB, **2,000 uploads/month**; going over blocks Blob for 30 days ([pricing](https://vercel.com/docs/vercel-blob/usage-and-pricing)) | The lockout is a risk for a live demo                                                                                                                                                                                                   |
| UploadThing                                        | 2 GB (secondary; 16 MB per file on free, one source)                                                                                 | Simple DX; privacy model unverified                                                                                                                                                                                                     |
| Cloudinary                                         | 25 credits/month ([docs](https://cloudinary.com/documentation/developer_onboarding_faq_free_plan))                                   | Built-in resizing; private delivery may be paid                                                                                                                                                                                         |
| Cloudflare R2                                      | 10 GB free                                                                                                                           | Needs a card to enable, so it's out                                                                                                                                                                                                     |

### The rest

- **Email:** the existing Forward Email SMTP sender (Better Auth sends through it).
- **Search:** Postgres full-text search on Neon, unchanged.
- **Link previews:** Vercel Node function with `after()`, unchanged.
- **Retrying event publishes:** events are hints (plan v3) and clients catch up from Postgres, so publishing after commit is best-effort by design. A Durable Object can also be called straight from the send action.

## Candidate stack (Claude's lean before GPT and Avi; outcome below)

Next.js on Vercel · **Neon** (branch per PR) · **Drizzle** + RLS via `set_config` · **Better Auth** · **Cloudflare Durable Objects** for realtime · **Backblaze B2** for photos · Forward Email SMTP.

### What it changes in plan v3

- **ADR 0004 is superseded.** Postgres Changes is gone. The send action commits, then notifies the channel's Durable Object. The DO checks membership when a socket connects, holds the sockets, fans out events, and kicks removed members. Typing and presence also live in the DO, so no third-party presence quota.
- **More code we own:** the WebSocket protocol, reconnection, the DO's membership checks (a signed short-lived token from Next.js, re-checked on membership change).
- **Extra deploy target:** a Cloudflare Worker, with its own CI job, path-filtered.

## GPT's red-team of the candidate stack

Full text: [review](../ai/reviews/2026-12-20-backend-options-gpt.md). In short:

- **Recommends Ably over Durable Objects:** +4–7 days over the Supabase plan, against +8–14 for Durable Objects. Pick Durable Objects only if realtime infrastructure itself is the portfolio centerpiece.
- **P0 risks:**
  - RLS through the Neon pooler: `set_config(..., true)` inside an explicit transaction, failing closed when it's unset;
  - separate database roles for auth and for the app;
  - revocation, since even content-free events reveal activity;
  - B2 signed reads can't be revoked after issue (keep TTLs short).
- **A gap that also affects v3:** seq catch-up misses edits, reactions and RSVPs, so it needs a mutation cursor or explicit invalidation.
- **Before committing:** a 1–2 day spike proving pooled RLS isolation, private-channel revocation when a notification is dropped, and browser-to-B2 uploads.

After the review, Claude found that Ably has a Token Revocation API, which addresses GPT's main concern about Ably.

## Outcome so far (2026-12-20)

- **Realtime: Ably** (Avi, GPT's pick) over Cloudflare Durable Objects. Less code we own; token revocation covers removed members.
- **Storage: Neon Object Storage** (Avi) over Backblaze B2. Found while provisioning Neon; checked before choosing, see [provisioning](provisioning.md).
- **Neon Realtime (beta)** was also found and is noted, not chosen: no RLS support yet and no typing/presence, which the spec needs.
- **Nothing is final until the proving spike passes.** Its results go in `docs/spikes/` and decide the ADRs that supersede 0002 and 0004.
