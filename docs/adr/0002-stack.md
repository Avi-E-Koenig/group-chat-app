# 0002. Stack: Next.js + Supabase + Vercel

- **Status:** superseded by [ADR 0006](0006-stack-neon-ably.md) (proposed, 2026-12-20). Accepted 2026-12-20; the Supabase free plan had no project slot left.
- **Decided by:** Avi, after asking for an independent recommendation: "consult GPT and recommend a stack based on the product we are making."
- **Drafted by:** Claude Code. **Reviewed by:** GPT ([stack review](../ai/reviews/2026-12-20-stack-gpt.md)).

## Context

The product is a real-time group chat with strict privacy. A private channel's content must never reach non-members, including over sockets. It also needs a guest mode that never touches the database, server-side link previews (a Node runtime, for DNS pinning), and photo uploads. It has to run free for months as a portfolio link, and be built by Avi with parallel AI agents, so CI must be fast.

To avoid anchoring, GPT was given the product, the constraints and six candidates, but not Claude's preference.

## Options (GPT's ranking)

1. **Next.js + Supabase** (Postgres, Auth, Realtime, Storage) on Vercel.
2. Next.js + Convex: reactive queries simplify sync, but guest-mode parity is harder.
3. Next.js + Ably/Pusher + Postgres: a strong transport, but consistency between the database and the broker becomes ours.
4. Our own WebSocket server on Render: the best systems showcase, but it sleeps after 15 minutes and is ours to run.
5. Cloudflare Durable Objects: cross-room search, unread counts and authorization get complex.
6. Firebase: Storage needs a card (Blaze plan), so it's out.

## Decision

Option 1. It's also the free stack the challenge spec recommends. Avi already knows RLS, migrations and the release pipeline from the previous project, so effort goes into real-time correctness rather than new tooling.

## Consequences

- Supabase free tier: 200 concurrent Realtime connections, 2M messages a month, and the project pauses after a week idle. Hence a scheduled database ping.
- Supabase's default mailer only reaches the project team, so the existing custom SMTP sender is reused.
- Revisit (per GPT) if measured fan-out exhausts the Realtime quota (then Ably), or if an always-on server becomes affordable.
