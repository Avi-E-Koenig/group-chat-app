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
- **Avi** clicked Start challenge on FM. Claude downloaded the starter in its own browser session, at Avi's request ("make sure to spin up your own browser"). It added the starter unmodified (PR #2); spec and guidance stay local under the starter's `.gitignore`.
- **Claude** read the spec and revised the plan to v2: guest data layer, the spec's revocation, preview and keep-alive rules, delivery in FM's seven stages.
- **GPT round 2** checked v2 against the spec ([review](reviews/2026-12-20-plan-v2-gpt.md)). Biggest catch: v1's periodic re-sync would break the spec's "no polling" rule. GPT retracted its own round-1 suggestion, and the plan now re-syncs only on reconnect, focus or a detected gap.
- **Avi:** "open and close browser as you need info but don't keep it open when not used", to save resources for parallel sessions.
- **Decisions by Avi:**
  - Ordering: per-channel seq + (createdAt, id) ([ADR 0003](../adr/0003-message-ordering.md)).
  - Preview images: copied to our storage ([ADR 0005](../adr/0005-preview-images-copied.md)).
  - Design challenges: decided per stage.
  - Stack: "I want you to consult GPT and recommend a stack based on the product we are making."
- **GPT round 3** recommended a stack independently: Next.js + Supabase + Vercel first of six. It also proposed Postgres Changes for durable events, because access is checked per event ([review](reviews/2026-12-20-stack-gpt.md)). **Avi accepted both** ([ADR 0002](../adr/0002-stack.md), [ADR 0004](../adr/0004-live-events-postgres-changes.md)). Plan → v3.
- **Process fix.** Avi spotted that GPT runs had hung silently several times, and that neither Claude nor GPT noticed until he asked. Claude found the cause (an open stdin pipe), and designed a watchdog wrapper with GPT. Every review now runs through it; details in the round-3 review.
- **Avi** paused the grilling: the Supabase free plan is full (2 projects), and a paid tier isn't worth it for a demo. "The strongest candidate is Neon … explore complementing it with other technologies", e.g. NextAuth or Auth0.
- **Claude** compared auth, realtime and storage options on current free tiers ([options](../plan/backend-options.md)). **GPT** red-teamed them twice ([review](reviews/2026-12-20-backend-options-gpt.md)), and both runs went through the new watchdog wrapper without a hang. Open for Avi: Ably or Cloudflare Durable Objects for realtime, and a 1–2 day proving spike before committing.
- **Avi decided:** Ably for realtime, GPT's pick, over Cloudflare Durable Objects. Before writing ADRs, run a 1–2 day **proving spike** on the three risks GPT named: pooled RLS isolation on Neon, live revocation on Ably, and browser uploads to B2. The spike's results decide the ADRs that supersede 0002/0004.
- **Provisioning.** Avi signed up for Neon, Ably and Backblaze in Claude's browser session; Claude created the resources, checked every key with a live call and closed the browser after each step ([provisioning](../plan/provisioning.md)). Neon had to go through Vercel's integration, because Avi's Neon organization is Vercel-managed.
- **Discovery mid-provisioning.** Neon's setup pages showed **Object Storage** (S3-compatible, files branch with the database) and **Realtime** (beta live queries), neither known when the options doc was written. Claude flagged both before creating anything on Backblaze. Realtime was ruled out (no RLS, no typing/presence).
- **Avi:** "Based on what we discovered so far, what do you think is the right approach here?" Claude recommended Neon Object Storage, naming two unchecked assumptions: that it works in a Vercel-managed org, and whether it's beta.
- **Avi:** "check the two things that you haven't checked yet, and then let's make a decision." Claude checked the docs (no answer on Vercel, no beta label) and then the live API (storage enabled on our branch). Only the credentials endpoint is marked beta.
- **Avi decided: Neon Object Storage** over B2. Claude created a private bucket and a read/write credential, and verified signed upload, signed download and that unsigned reads are refused.
- **Avi:** "document and reflect this thought process and your checks so far in the repo" before starting the spike.
- **Proving spike** ([results](../spikes/2026-12-20-backend-proof.md), code in `spike/`). Avi: "ok" to Claude's three-check plan. All three passed, and each turned up something the plan didn't know:
  - **Database:** the transaction-local pattern held across 4,000+ pooled requests and fails closed. A deliberate negative control showed a session-level setting leaking to other requests, even across drivers. Claude's first run caught that by accident, because the control ran before a clean check. So the user-setting helper becomes a code-level rule with a CI check.
  - **Ably:** revocation cut a removed member off in 70–190 ms, with nothing delivered afterwards and rejoin refused. Found: new accounts bill per user and refuse the classic SDK, so the app moves to `@ably/pubsub-server` + `@ably/pubsub-device`. Also, a 1.4 s clock lag on this machine plus the token fetched during revocation locked the user out for ~20 s. Fixed with `queryTime` and a 2 s retry; Claude measured the skew before choosing the fix.
  - **Storage:** browser upload with progress, 5 s signed reads that expire, and enforced size all work out of the box. Content type was **not** enforced (an HTML file went through a JPEG link) until the header was signed, so uploads also get a real-type check.
- **ADRs 0006–0009 drafted** (Avi: "yes make sure to PR and manage a clean organized professional commit history"). Claude marked Avi's decisions as decided and the rest as proposed. **GPT** reviewed the drafts ([review](reviews/2026-12-20-adrs-gpt.md)): accept 0006, revise 0007–0009. Claude checked every claim against the code first. Changes that came out of it:
  - The spike's Ably check ignored publish failures. It now has a control member and has been rerun (fix on PR #4).
  - Revocation now goes through an outbox.
  - Typing gets its own channel, so clients can't forge hints.
  - The database uses the WebSocket driver: the HTTP driver can't run interactive transactions.
  - Uploads are staged, validated and copied. Claude checked that Neon storage supports server-side copy first.
  - PR branches start from seed data.

  Two choices are left for Avi in 0007: the token-issue race (row lock vs versioned channels), and catch-up for edits (invalidation, now Claude's pick too, vs a change counter).

- **Avi decided** both open choices in ADR 0007, taking the recommended option each time: mint Ably tokens under a membership row lock, and catch up on edits, reactions and RSVPs by refetching views on reconnect, focus or a gap.
- **Avi chose Better Auth** as a library: "The part about better auth sounds good." Every component of ADR 0006 is now decided; the ADRs as a whole wait for his acceptance.
- **Avi accepted ADRs 0006–0009** after a plain-language summary of each and its cost: "I approve." Next: plan v4, then resume the grilling.
- **Detour: diagrams.** Avi pointed Claude at an open-source Mermaid skill (https://github.com/mgranberry/mermaid-diagram-skill) and asked for one "tailored for you". It has no license, so Claude wrote its own user-level skill from the ideas, without copying files:
  - when to draw and when not;
  - accessible titles and descriptions;
  - a palette that works in GitHub's light and dark modes;
  - a checker that renders every diagram in both, which Claude then looks at.
- **Plan v4 with diagrams** (Avi: "let's go over the design markdown and architecture and add some visuals"). `DESIGN.md` was left alone: it is FM's visual design spec (tokens and swatches), where a diagram would be decoration. The plan was still v3 (Supabase), and diagrams must match the accepted ADRs, so Claude rewrote it as v4 and added seven diagrams. Rendering caught three layout problems (crossing lines, dark-mode text hidden by a highlight, an ambiguous edge); each was fixed and re-checked.
- **GPT** checked v4 against the ADRs and the spec ([review](reviews/2026-12-20-plan-v4-gpt.md)); Claude verified the spec claims and folded in all 21 gaps.

## 2026-12-22: the full grilling, plan v5

- **A fresh Claude session** took over through a written handoff. Claude recommended a short grilling limited to stage 1; **Avi chose the full grilling** instead.
- **Avi decided**, in rounds of two questions, taking Claude's recommendation unless noted:
  - Threads: side threads, participants-only unread, no spoiler feature ([ADR 0010](../adr/0010-side-threads.md)).
  - Navigation: a stable channel order with an Unread filter, list then conversation on phones, one Ctrl/Cmd+K dialog for jumping and search.
  - Notifications: badges plus an Activity list, three levels, club mute, quiet hours ([ADR 0011](../adr/0011-notifications.md)).
  - Scope: the multi-user e2e differentiator, no agents. Claude recommended edit/delete as the only Stretch feature; **Avi added roles**, then limited them to access ([ADR 0012](../adr/0012-roles-and-access.md)).
  - UI: Tailwind v4 + Radix ([ADR 0013](../adr/0013-ui-stack.md)).
  - Sign-up limits, one spec per stage with small PRs, submission after stage 6.
- **Avi** ran `/gpt-review` before confirming. **GPT** reversed no decision but found gaps ([review](reviews/2026-12-22-grilling-gpt.md)). Claude rejected two of its suggestions, with reasons.
- **Avi** defined "mentions only" (bold name, no count) and confirmed the shared understanding, choosing the bigger stage 1 over amending ADR 0008.
- **Claude** wrote plan v5 and ADRs 0010–0013. Next: the stage 1 spec.
- **Avi** merged plan v5 ("proceed") and gave Claude permission to work through this task autonomously. Claude keeps merges, paid services and anything irreversible for Avi.
- **Claude** wrote the stage 1 spec ([#8](https://github.com/Avi-E-Koenig/group-chat-app/issues/8)) and split it into eight tickets, then built the first one: the scaffold and CI skeleton.
- **Claude** built the reconcile reducer (#13). Property tests found one hidden-gap bug, then **GPT** found a second one that the simulation was too kind to produce ([review](reviews/2026-12-22-reconcile-gpt.md)). Both are fixed. The simulation is harsher, and six deliberately planted bugs are each caught.
- **Avi** let Claude merge stage 1 PRs once CI is green, with a GPT review first for auth, RLS, realtime and storage. He also approved setting up Vercel, the secrets and the Neon roles, tables and test branches; anything that costs extra, or deletes something Claude didn't create, still needs asking.
- **Claude** merged #17 and #18, and put the placeholder on its first live URL, https://usuals-ten.vercel.app, from Frankfurt. The browser tests pass against it.
- **Avi:** "you are authorise to proceed merge and act until goal is met", the goal being stage 1.
- **Claude** built the database foundation (#11). **GPT**'s review led to a simpler and stricter design: messages are written by one database function ([review](reviews/2026-12-22-database-gpt.md)). The migrations are applied to Neon, and 300 mixed requests through its pooler each saw only their own user.
- **Changed from the plan:** database tests run on a throwaway Postgres 18 instead of Neon branches. Auto mode blocked Claude from creating a Neon API key, and the container turned out faster and needs no secret.
- **Claude** built sign-in (#12) with Better Auth under its own database role. **GPT** found that a failed sign-out was reported as a success ([review](reviews/2026-12-22-sign-in-gpt.md)); fixed and tested.
- **Claude** built the guest view (#14) on one `ChatSource` that members will share. The script writes to a store and then only hints, so scripted and real messages take the same path.
- **Changed from the plan:** no TanStack Query for now. The channel store already does the fetching, retrying and merging that stage 1 needs, and a second cache beside it would have to be kept in step. Worth another look when stage 2 adds unread counts.
- **Changed from the plan:** avatars are drawn on our own server, so dicebear.com never learns who is in which club.
- **GPT** found timings in the guest view's store where private messages could come back after access was lost ([review](reviews/2026-12-22-chat-source-gpt.md)); all fixed and tested.
- **Claude** built live tokens and the revocation outbox (#15). The sweep runs every 30 minutes rather than more often, because each run wakes the free database; signing out and every new token also work through the outbox.
- **GPT** reviewed live access ([review](reviews/2026-12-22-live-access-gpt.md)): one failing revocation held up the rest, and a token request could deadlock with leaving a club. Both fixed.
- **Claude** built messaging between two accounts (#16), with the sample run club as its first club. Invite codes from the ticket wait for stage 3, because nothing can use one yet.
- **GPT** found that a page could act as whoever signed in last in the same browser ([review](reviews/2026-12-22-live-messages-gpt.md)). Every request now names the person the page belongs to.
- **Claude** deployed stage 1 by hand and checked its "Done when" on the live site at 375 px with the keyboard alone: two accounts chat without a refresh (0.3 to 0.8 s in nine messages), guests see typing and then a message, a signed-in stranger is refused by the API and by Ably, and signing out ends the open connection and the old token. Database access was checked separately, by the RLS tests. Still open in #10: preview databases, the gated production workflow, the storage credential and the Frankfurt database latency. **Avi** checks the live demo before stage 1 closes.
- **Avi** approved a Neon API key limited to this project, and asked for `main` to require green CI. **Claude** created the key and a ruleset: `all-checks` must pass before anything reaches `main`, with no exceptions for admins.
- **Claude** gave previews a database: one Neon branch made from the schema only, with made-up data. The plan has one branch per PR. That needs a Vercel token in GitHub, which would also run the production workflow, so it waits for Avi. Until then a PR with a new migration needs `pnpm db:preview` run by hand, and every preview shares its result.
- **Avi** made a Vercel token for GitHub. **Claude** built the two workflows it was for: production deploys itself after a merge, and each PR's preview gets its own copy of the preview database. The secrets are meant for GitHub environments that only `main` can use, and a PR contributes only its SQL files.
- **Avi** chose `usuals.avi-koenig.dev` as the site's address. The old `usuals-ten.vercel.app` redirects there, because sign-in only works on one address.
- **Avi** closed stage 1, approved the stage 2 spec (#31), and lets Claude merge stage 2's PRs on the same terms: checks pass, and anything touching access gets a GPT review first.
- **Claude** noticed that loading older messages by time and id, as ADR 0003 said, could skip one of two messages sent in the same millisecond. **Avi** chose seq for both directions.
- **Claude** built unread counts and the "New" line (#33). Members can see each other's membership rows, so the read position is a column the app can't select: nobody can look up what someone else has read. A screenshot caught what the browser tests had missed: on phones, jumping to the line pushed the header off the screen.
- **GPT** reviewed unread counts ([review](reviews/2026-12-22-unread-gpt.md)): an old answer could bring a count back, and a failed read was not retried. Both fixed. The first fix could loop forever, which the tests caught.
- **Claude** built mentions (#34). The database reads them from the text while it stores the message, so the app can't notify anyone by itself. A mention's badge is filled and says "@", and the ordinary count became an outline, to keep the two apart without relying on color.
- **GPT** found the notification access sound ([review](reviews/2026-12-22-mentions-gpt.md)), and one way a count could return after losing access. Fixed.
- **Claude** built editing and deleting (#35). Every message counts its changes, so an older copy that arrives late never replaces a newer one.
- **Claude** found that the random tests behind "no lost or doubled messages" were much weaker than reported since stage 1: about five steps long on average, because fast-check keeps lists short by default. At up to 80 steps, 10,000 times, they found a bug in this ticket's new code: an edit heard of before its message had loaded could be forgotten, which left the old text on screen. Fixed, and 800,000 more runs found nothing else.
- **Claude** moved sending, editing and deleting from server actions to ordinary requests with a time limit, which differs from the plan. On a dead connection, one stuck send would have held up all the others.
- **GPT** reviewed it ([review](reviews/2026-12-22-edit-delete-gpt.md)). Five findings fixed, four left as they are with reasons.
- **The PR's own preview database** caught a migration that would have stopped the release. Postgres 18.7 doesn't add a column to a table while a function takes its whole row, and the local 18.6 did. The function takes the message's id now.
- **Stage 2 is done.** Claude checked it on the live site with two accounts in three browsers, one of them cut off from the network for 60 seconds without closing its connections. What the other person sent arrived once and in order, the failed send went through once on retry, and reading in one browser cleared the count and the mention in the other. After a silent cut like that, the notice took 39 seconds to show, and catching up took 23 seconds once the network was back.
- **Avi** approved a small safety PR. **Claude** built it: a missing or short sign-in setting is named in the error, only previews fall back to Vercel's own address, and a missing schedule secret answers 500 with a log line. The check after each deploy now covers that secret too.
- **Avi** keeps the project's keys on this computer.
- **Avi** approved the stage 3a spec (#42) and lets Claude merge its PRs on stage 2's terms. His decisions: admins may also delete channels and take people out of channels, both only where they are in them. Any member can share the club's invite link. A channel stays public or private for good. Sign-up opens in stage 3b, together with email checks.
- **GPT** reviewed the spec before that ([review](reviews/2026-12-22-stage-3a-spec-gpt.md)). It led to limits on clubs and channels per person, one fixed order for database locks, and moving live revocation into the tickets that need it.
- **Claude** built several clubs (#43). Every club and channel has its own address, and one you can't open gives the same page whether it exists or not. The old `?channel=` addresses are gone; they now open the first club. The browser tests found that the channel list on phones had no main heading or landmark, which was older than this ticket. Fixed.
- **Claude** built starting, editing and joining a club (#44). A browser test caught that a newcomer showed as "Former member" to anyone who knew them from another club.
- **GPT** reviewed it ([review](reviews/2026-12-22-start-and-join-gpt.md)). Access held up. Seven findings about lock order, stale tokens and wording are fixed, and one moved to #45.
- **Claude** merged #44, and the browser tests on `main` then stopped its release: a message didn't show up in a club that had just been started. The trace showed that the page got the notice, but the open channel never heard it. If two parts of a page listen to a channel while Ably still refuses it, Ably drops the second listener without a word. It depends on timing, so it had passed until then. Fixed, with a test that forces that order against the real Ably.
- **Claude** built channels (#45): make, edit, join, leave, add, take out and delete. One database trigger covers every way out of a channel, so no path can forget to cut off the live connection. Going back to the spec showed that the guest's Back Row club listed a nameless "private channel" since stage 1, although private channels should never be in the list. Fixed.
- **GPT** reviewed it ([review](reviews/2026-12-22-channels-gpt.md)). Four findings fixed, among them messages that could come back on screen after access was lost, and a migration that could deadlock with someone joining a club. One goes into #46, and the rest are explained in the review.
- **Claude** built roles, leaving, removing people and deleting a club (#46). A screenshot showed that the buttons for deleting things were black, because the button's own color won over the red. They have a look of their own now.
- **GPT** reviewed it ([review](reviews/2026-12-22-roles-gpt.md)). No role can do more than it should. Six smaller findings fixed, among them an old mention that came back when its message was edited after the person had left and returned.
