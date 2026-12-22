# GPT review: the grilling decisions, before plan v5

- **Date:** 2026-12-22 · **Reviewer:** GPT via Codex CLI, read-only, through the watchdog wrapper (60 s).
- **Question:** do Avi's 18 grilling decisions and Claude's assumptions contradict the spec, the ADRs or each other? The review's `brief-grilling.md` citations point to the brief, which isn't in the repo.
- **Outcome:** no decision reversed. Claude compared the points against the spec and ADRs, and Avi accepted the resulting changes with plan v5.

Accepted:

- Thread replies share the channel's seq, and unread is a count of eligible rows.
- Notifications are written in the event's transaction, and every read re-checks access.
- The other person keeps a DM after a removal. Role rules are spelled out.
- Stage 1 gains the DM and private-channel policies and the outbox with sign-out revocation: ADR 0008 and ADR 0007 already implied both.
- "Mentions only" had no defined difference from "everything". Avi chose a bold name without a count.
- Smaller: thread typing carries a parent ID, quiet hours get a local boundary timer, submission checks move to stage 6.

Rejected:

- **Keep counts visible on muted channels.** The spec's notification challenge names unread badges as something controls may change.
- **Cut the public "quiet until" text.** Avi chose it, and the spec asks how other members would know.
- **Record the UI libraries only in the plan.** They got a short ADR (0013), because the choice was Avi's and had real alternatives.

## Review (verbatim)

### Risks and contradictions

- **Unread arithmetic breaks.** `latest_seq − last_read_seq` includes replies, own messages and tombstones. Count eligible rows after the cursor instead. `architecture.md:169`, `0003-message-ordering.md:22`
- Filtering replies from catch-up creates permanent false gaps. Consume every seq before projecting the channel timeline. `architecture.md:165`, `data/README.md:48`
- Define thread participation start, whether historical replies count, and whether the badge counts threads or replies. Reading the channel must never clear thread mentions. `brief-grilling.md:22–23`
- **Mute conflicts with Core.** Hiding unread counts undermines channel, club and phone navigation requirements. Keep passive counts visible, suppress attention styling and Activity instead. `core-requirements.md:43,97–102`
- **Recipient-only notification RLS leaks history after removal.** Require current source access on every Activity, mention and aggregate query. Purge cross-channel caches and reject stale fetch responses. `0007-live-events-ably.md:50`, `core-requirements.md:65–66`
- Private channel mentions embedded in public messages need viewer-specific rendering after removal, including cached search and Activity snippets. `architecture.md:256–257`, `data/README.md:28`
- Edits need explicit mention semantics. Deduplicate by recipient and original message, remove stale mentions on edit/delete, and define newly added mentions. `core-requirements.md:290–293`
- **Roles are partial #15.** Specify who promotes whom, protect the owner, resolve admin channel deletion/removal rights, and explicitly document omissions. `core-requirements.md:60–62,261–267`
- Club removal must preserve the other participant’s readable DM history while denying the removed user everything. Cascading conversation deletion breaks this. `core-requirements.md:40,262`
- Admin authorization must check current role and channel membership transactionally. Demotion requires immediate write denial, token revocation only where capabilities change. `0008-database-access-rls.md:16–23`, `0007-live-events-ably.md:36–44`
- Revocation leaves a documented metadata exposure window, potentially longer on failed jobs. Avoid claiming instantaneous event isolation. `0007-live-events-ably.md:36–38,68`
- Quiet hours need overnight/DST behavior, viewer-local expiry display and a local boundary timer. Read-time evaluation alone leaves an open tab stale. `brief-grilling.md:31`, `architecture.md:166`
- Define precedence across club mute, channel overrides, quiet hours, direct mentions and RSVP changes. Specify what “everything” actually adds. `brief-grilling.md:25–32`
- Guest parity starts with each feature. Derive thread cursors from rebased timestamps, filter agent questions/reactions too, and reset preferences on reload. `data/README.md:16–21,38,48`, `milestones.md:12`
- Thread typing currently cannot be routed with a user-ID-only payload. Add an optional parent ID. `architecture.md:134`, `data/README.md:65`
- **Stage ordering conflict.** ADR 0008 requires DM/private/removal policy tests in stage 1. Sign-out revocation also cannot wait until stage 3. `0008-database-access-rls.md:32–36`, `milestones.md:25`, `architecture.md:375`
- Submission after stage 6 is reasonable if the README and live submission checks move forward too. `milestones.md:112–115`

### Simplifications

- Keep stage 2 edit/delete and tombstones. Reuse invalidation for summaries, search and Activity.
- Batch notification inserts, reuse existing channel hints, and avoid separate Ably publishes per recipient where possible. `architecture.md:71–75,137–138`
- Keep guest controls local. Skip historical Activity reconstruction beyond seeded mentions and scripted events.
- pnpm, Vitest and Playwright are sufficient. Write ADRs for threads, notifications and authorization. Record UI library choices in the plan.

### Open decisions

1. **Shared channel seq.** One contiguous catch-up stream, independent monotonic channel/thread read cursors, indexed filtered counts.
2. **Transactional fan-out on write.** Store idempotent event references, apply mute at event time for Activity, quiet hours at display time, and access checks on every read.
3. **Keep 3a/3b.** Roles belong with membership authorization in 3a. Implement moderator actions alongside their respective features.
4. **Minimal foundations in stage 1.** Include club-scoped conversations, memberships, DM authorization fixtures, seq, tombstones and revocation outbox. Add nullable parent IDs, thread reads and notifications incrementally.
5. **First cut — public quiet-until status.** It adds privacy, timezone and synchronization work for little demo value. Keep personal quiet hours and prioritize multi-user privacy tests.
