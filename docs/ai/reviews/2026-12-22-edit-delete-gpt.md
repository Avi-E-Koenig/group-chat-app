# GPT review: editing and deleting (#35)

- **Date:** 2026-12-22 · **Reviewer:** GPT via Codex CLI, read-only, through the watchdog wrapper.
- **Question:** other people's messages, erased text that survives, rollback, and changes that get missed. Line numbers refer to the version GPT read.

Accepted:

- **A send whose answer got lost could come back as a failed draft**, even after the message was deleted. It is dropped as soon as the stored message turns up.
- **Rows from a rolled-back server**, which have no change count, were ignored. They count now.
- **An edit can be the first news of a message.** It now also counts as an ordinary hint, and the random tests no longer hide that case.
- **A slow save closed the form of another message** opened meanwhile.
- **"Keep it" still worked after the deletion had started.** It no longer does.

Not changed:

- **A removal at the same moment as an edit:** the order is as if the edit came just before, the same as for sending. Both check access under the channel's lock.
- **Editing the same message on two devices:** the last save wins. It is one person's own text.
- **Mentioning someone again after taking the mention out** notifies them again. By then it is a new mention, and the old record is gone.
- **One flag instead of a list of changed messages:** reactions will use the same path in stage 4, and rereading everything loaded for each would be a lot.

Found by Claude afterwards, while preparing the check with a real dropped connection: message requests had no time limit, and server actions wait for each other. On a dead connection, one send would hang and hold up the rest. They are now ordinary requests that give up after 10 seconds.

## Review (verbatim)

### Bugs, in priority order**

- **High — removal race.** `drizzle/0007_edit_delete.sql:13-24,39-49` locks the conversation, neither membership row. A membership deletion can commit between authorization and mutation unless removal also locks that conversation. `0005_read_positions.sql:70-78` shows the membership-locking precedent.
- **High — erased text survives locally.** `lib/source/chat-source.ts:186-187,368-376,414-418` hides pending sends without removing them when their stored copy arrives. Lose the send response, delete the confirmed message, reopen the channel — the original failed draft can reappear.
- **High — rollback breaks newer clients.** `lib/realtime/reconcile/channel.ts:175-177` compares against `undefined` when the previous server omits `rev`. Even brand-new rows fail insertion, potentially causing endless catch-up requests. Default missing revisions to zero.
- **Medium — stale edits overwrite newer edits.** `app/chat/composer.tsx:33-35,66-70` initializes once. Another device edits the message, then saving the untouched original restores it. SQL accepts no expected revision (`0007_edit_delete.sql:8,22-24`).
- **Medium — repeat notifications.** `0007_edit_delete.sql:25-28` deletes mention history. Remove and re-add a mention and `0006_mentions.sql:32-39` creates another notification. This violates the lifetime interpretation of “already mentioned.”
- **Medium — missed sends.** `channel.ts:70,101-102,109-116` never advances `known` on changed hints. Drop the original send hint in an empty channel and the subsequent edit hint does nothing. In populated channels it can insert beyond a gap without fetching the gap.
- **Medium — test masks that case.** `channel.property.test.ts:245-246` always injects the latest ordinary hint before settling.
- **Medium — stale completion discards another draft.** `app/chat/message-list.tsx:110-114,285-288,340` lets Save A finish after opening editor B and unconditionally closes B.
- **Low — misleading cancellation.** `app/chat/delete-dialog.tsx:30-34,41-44,60-62` allows Escape and “Keep it” after deletion has started.
- **Low — unbounded invalidations.** `channel.ts:73-74,101-102` retains every below-start hint until some refresh actually runs.

**Simplifications**

- Use one dirty flag and reread the loaded window at this scale. Keep revision merging and pagination.
- Treat every changed hint as an ordinary sequence hint too. Retire pending drafts whenever authoritative rows arrive.
- Use one discriminated editor/dialog state and guard asynchronous completion by operation identity.

**Answers**

1. **Ownership looks sound, removal safety unproven.** Author filtering and uniform refusal prevent straightforward existence disclosure, but the supplied files establish no shared removal lock.
2. **Yes, locally.** SQL clears the body and deletes notifications atomically, and revision merging rejects older answers, but pending drafts and stale editors retain text.
3. **Forward yes, rollback partially.** Old SQL projections remain compatible. Old clients render blank tombstones and ignore changes, while newer clients mishandle missing revisions.
4. **Yes, changes can be missed or stalled.** Ordinary refresh pagination progresses, but changed-only delivery, continuous foreground fetching, and rollback responses break convergence assumptions.
