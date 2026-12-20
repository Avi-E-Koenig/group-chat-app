# Process log

Newest last. Quotes are Avi's words (voice-dictated, transcription lightly corrected).

## 2026-12-20: choosing the challenge, first plan

- **Choice.** Claude listed the Advanced/Guru challenges not yet done, with the signal and cost of each. Avi picked **Group chat app**, Claude's recommendation: real-time is the skill missing from the portfolio, and it reuses the Next.js + Supabase setup of the previous build.
- **Brief from Avi:** "really focus on this one to create quality code, quality architecture … heavily reliant on sockets and events … discuss the plan, architecture, best practices, structure, efficient CI/CD … if we could have split the CI/CDs into smaller chunks, we would be able to wait less on deployments … Consult GPT."
- **Claude** drafted plan v0, then checked Supabase Realtime facts in the docs (private database broadcasts, RLS on `realtime.messages`, free-tier limits).
- **GPT** red-teamed v0 ([review](reviews/2026-12-20-architecture-gpt.md)). Main change: socket events are hints and the database is the truth, with a subscribe/buffer/fetch/merge handshake and periodic re-sync. CI moves to path-filtered parallel jobs behind one required check, targeting 3–5 min per PR (was 6–19).
- **Claude** folded every finding into [plan v1](../plan/architecture.md).
- **Avi** asked for this repo to be public from the start, with the plan as the first PR and the AI process recorded ([ADR 0001](../adr/0001-build-in-the-open-with-ai.md)).
- **Open, waiting for Avi:** stack confirmation, link previews now or later, and the product decisions (threads, phone navigation, notifications) after reading the starter spec.
