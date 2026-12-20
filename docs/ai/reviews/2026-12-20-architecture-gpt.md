# GPT review: architecture + CI/CD plan (v0 → v1)

- **Date:** 2026-12-20
- **Reviewer:** GPT, via the Codex CLI (`codex exec -s read-only`), acting as a read-only critic. It can read files but not change them.
- **Author of the plan:** Claude Code. **Decision-maker:** Avi.
- **Why:** Avi asked for the plan to be red-teamed by GPT before any code: "Consult GPT".

## What GPT was given

A brief, written by Claude, with:

- Avi's goal in his words: _"really focus on this one to create quality code, quality architecture … heavily reliant on sockets and events … if we could have split the CI/CDs into smaller chunks, we would be able to wait less on deployments."_
- Context: portfolio demo, small scale (tens of users plus a guest demo), Supabase free tier. Built by Avi with several parallel Claude Code sessions, so slow CI blocks everyone. The previous project's CI took 6–19 min per PR and 8–10 min per release.
- The v0 plan, plus pointers to the previous project's workflows.
- Six open decisions: the Realtime approach, how sequence numbers are made, the client state cache, where link previews are fetched, the CI split, and the module layout.

The first run timed out after 10 minutes while exploring the whole previous repo. The second run was limited to the brief, the plan and the workflow files.

## GPT's answer (verbatim)

## 1. Risks and mistakes

- **Broadcast is best-effort.** Treat `broadcast_changes` as a notification mechanism. Never assume delivery, ordering, replay, or exactly-once semantics.
- **`seq > lastSeen` is insufficient.** Receiving 103 before 102 must never advance the contiguous cursor past 101.
- Subscribe → await `SUBSCRIBED` → buffer events → fetch authoritative catch-up → merge/dedupe → drain buffer. Repeat on reconnect.
- A dropped final event produces no detectable sequence gap. Reconcile on focus, reconnect, and periodically while active.
- Message sequence numbers cannot recover missed edits, deletions, reactions, previews or RSVPs. Refetch the visible window and associated state on reconnect.
- `broadcast_changes` exposes row-shaped payloads. Avoid sensitive columns. Prefer `realtime.send` for explicit, versioned payloads.
- Private channels require `private: true`, authenticated Realtime sessions, and `SELECT` policies on `realtime.messages` checking topic membership.
- Restrict `INSERT` policies separately for typing and Presence. Client Broadcast permissions could allow forged authoritative events. Separate ephemeral topics.
- Membership revocation may leave existing subscriptions authorized until reauthorization. Test removal with a live socket. Avoid broadcasting sensitive content if immediate revocation matters.
- Idempotency requires a database unique constraint on `(sender_id, client_msg_id)`, stable IDs across retries, and returning the original result. Handle concurrent retries before allocating sequence numbers.
- `SECURITY DEFINER` everywhere increases risk. Restrict execution grants, fix `search_path`, derive identity from `auth.uid()`, and use invoker security where sufficient.
- Unread cursors must advance monotonically with `GREATEST`, only when actually viewed. Exclude self-authored messages and define thread/deletion semantics.
- Persist mention/DM notifications transactionally with unique recipient/event keys. Notification dismissal and channel read position are distinct.
- Presence fan-out, overlapping tabs, typing and idle subscriptions consume quotas. Scope Presence to the active club, debounce typing, expire locally, and track multiple connections per user.
- Budget against concurrent connections, monthly delivered messages, event throughput, joins and egress. Verify current Free limits before launch. Guest abuse is the biggest unpredictable cost.
- SSRF protection needs HTTPS-only URLs, validated IPv4/IPv6 DNS results, connection-time IP pinning, redirect revalidation, restricted ports, decompressed size limits and timeouts. Preview images need equivalent protection.

## 2. Simplifications

- One active conversation subscription plus a private user inbox topic for sidebar invalidations. Avoid subscribing to every channel.
- Use bounded snapshot reconciliation for mutable state. Skip durable event sourcing, custom socket infrastructure and distributed queues.
- Start with in-app mentions/DM notifications, one-level threads and a dedicated mobile conversation route.
- Skip offline persistence initially. Support retryable pending sends with stable IDs.
- Test actual unauthorized joins, forged events, membership removal, dropped tail events and concurrent duplicate sends.

## 3. Open decisions

1. **Supabase DB Broadcast.** Reliable enough with authoritative reconciliation and the subscription handshake above.
2. **Locked per-channel counter.** Negligible contention here. Allocate transactionally and retain deletion tombstones. Identity allocation can commit out of order.
3. **TanStack Query.** Own the pure reconciliation reducer and subscription lifecycle. Use Query as the sole server-state cache.
4. **Next.js Node route/worker.** Use controlled outbound connections with DNS pinning. Disable previews if safe fetching cannot be guaranteed. Avoid `pg_net`.
5. **GitHub Actions + Vercel prebuilt production deploys.** Git integration for previews only. Gate dependent releases on compatible migrations.
6. **Feature folders + `lib/realtime/{transport,subscriptions,reconcile,contracts}`.** Keep Supabase adapters separate from pure domain logic and React hooks.

## 4. CI/CD layout

| Job                                        | Trigger                                   | Target |
| ------------------------------------------ | ----------------------------------------- | -----: |
| Changes classifier                         | Every PR                                  |    10s |
| Lint, types, unit                          | Code/config changes, parallel             | 60–90s |
| DB migrations, RPC, RLS                    | Supabase, DB, auth, shared contracts      |   2–3m |
| Chromium critical flows                    | App, shared code, DB, dependencies, tests |   3–5m |
| Required aggregate check                   | Every PR, `always()`                      |     5s |
| Full three-engine suite                    | Nightly/manual                            |  8–12m |
| Production build + staging migration/smoke | Main, parallel where compatible           |   2–4m |
| Production migration → deploy → smoke      | Serialized production gate                |   1–2m |

- Require only the aggregate check. Validate classifier success and every expected job result. Fail on unexpected skips, failures or cancellations.
- Cancel superseded PR runs. Serialize production releases without cancelling active migrations. Prevent stale commits deploying.
- Expand schema before dependent deployments. Contract in a later release after rollback compatibility expires.
- Build with production `vercel pull` + `vercel build --prod`, then deploy matching `.vercel/output` using `--prebuilt --prod`. A normal Next build is insufficient.
- Benchmark before sharding. Repeated Supabase startup can erase the gain. Keep Realtime enabled in integration tests.
- **Critical-path targets:** docs <30s, static-only <2m, application PR 3–5m, release 3–6m.

**Review limitation:** The requested workflow YAML files were absent from both the working directory and HEAD. CI recommendations use the brief’s description. Current Supabase quotas were unverified under the read-only source restriction.

## What Claude did with it

Claude checked GPT's claims before folding them in. The free-tier limits were checked against Supabase's docs, which GPT could not read: 200 concurrent connections, 100 msg/s, 20 presence events/s, 2M messages/month.

**Accepted (now in v1):**

- Broadcast is treated as a best-effort hint. The database is the truth.
- Subscribe → buffer → fetch → merge → drain handshake.
- The cursor only advances without gaps.
- Periodic and on-focus re-sync, to catch a lost last message and changes to mutable state.
- `realtime.send` with explicit, versioned payloads instead of row-shaped `broadcast_changes`.
- Separate topics and INSERT policies for typing and presence, so clients can't forge message events.
- Membership removal tested with a live socket.
- Unique `(sender_id, client_msg_id)`, checked before a sequence number is allocated.
- SECURITY DEFINER only where needed, with minimal grants.
- Unread cursor only moves forward; notifications are rows, separate from read position.
- Presence scoped to the active club.
- Full SSRF checklist for link previews, and no `pg_net`.
- One conversation topic plus a per-user inbox topic.
- TanStack Query as the cache, fed by our own reducer.
- `lib/realtime/{contracts,transport,subscriptions,reconcile}` layout.
- CI: changes classifier, path-filtered parallel jobs, one required aggregate check, three engines nightly, `vercel build --prod` + `deploy --prebuilt`, expand/contract migrations.
- Measure before sharding e2e.

**Rejected:** nothing.

**Not settled by GPT (left for Avi):**

- Keep the same stack?
- Build the hardened link-preview fetcher now, or later?
- The product decisions the brief leaves open: threads, phone navigation, notifications.

**Known gap:** GPT could not see the previous project's workflow files (it reviewed a checkout without them). Its CI layout is based on the brief's description, not the YAML.
