# GPT review: direct messages (#55)

- **Date:** 2026-12-22 · **Reviewer:** GPT via Codex CLI, read-only, through the watchdog wrapper.
- **Question:** what an outsider can learn, races, lost or doubled first messages, closed conversations, counts and keyboard. Line numbers refer to the version GPT read.

All seven findings were right, and are fixed with a test each:

- **Lost queued messages.** What is written before the conversation exists now lives outside the page. Once the conversation is there, whoever started it, it takes over everything unsent, in order and under the same IDs. That also keeps a failed first message when they look elsewhere.
- **The live notice for a first message had no number.** The database function returns it now.
- **Waiting gave away that a conversation exists.** Sending checks membership before it waits for the lock, and changes to channels no longer look at direct messages at all.
- **One message ID used for two people** answered with the wrong conversation. The app never does that; the database refuses it now.
- **A conversation that closed while open** stayed connected. It stops listening at once, and nobody is left "typing".
- **The limit of 20 new conversations a day** started again after leaving the club and coming back.
- **Deleting the only failed draft** lost the keyboard focus. It goes to the message field.

The simplification GPT suggested is the fix for the first point.

## Review (verbatim)

**Findings, highest severity first**

1. **High · Lost queued messages.** Send A and B before A returns. A commits, its response is lost, but the home refresh succeeds. The draft unmounts, `sendDirect` returns null, and B is never forwarded or available to retry. `lib/source/clubs.ts:87–89`, `app/chat/new-direct.tsx:52–65`, `app/chat/clubs-view.tsx:201–215`.
2. **High · Invalid live hint.** Send a fresh DM. The outer SELECT uses its original PostgreSQL snapshot, so its LEFT JOIN cannot see the message inserted inside `send_direct`. `seq` is null despite its TypeScript type. The route publishes that value. Return the sequence from the function itself. `lib/db/messages.ts:46–54`, `drizzle/0011_direct_messages.sql:213`, `app/api/clubs/[id]/messages/route.ts:25`.
3. **Medium · Existence timing leak.** Probe a candidate DM ID while a participant is writing. An outsider’s send waits on the conversation lock before membership is checked. An invented ID returns immediately. Channel mutations similarly lock the owning club before excluding DMs. `drizzle/0011_direct_messages.sql:71–74`, `drizzle/0009_channels.sql:106–108`.
4. **Medium · Wrong conversation on reused client ID.** Send to Ben, then submit the same UUID to Cat. The retry lookup matches the sender’s membership alone and returns Ben’s conversation as success. Cat receives nothing. `drizzle/0011_direct_messages.sql:173–183`.
5. **Medium · Closed DM stays connected.** Keep the DM open while the other person leaves. Its ID remains in `openIds`, so the equality shortcut skips reconciliation. The connection checks closure only when subscribing. Existing typing/live state can survive closure. `lib/source/chat-source.ts:125–142,465–477`.
6. **Medium · Daily limit bypass.** Start 20 DMs, leave the club, rejoin, then start another 20. The limit counts only conversations where the sender still has membership. `drizzle/0011_direct_messages.sql:195–200`, `drizzle/0001_access.sql:77–78`.
7. **Low · Keyboard focus loss.** Delete the first failed draft message. There is no previous row to focus, and the focused button disappears. `app/chat/message-list.tsx:91–92,352–353`.

**Needless complexity**

`NewDirect` duplicates pending-message state, delivery and retry handling, then passes six inert callbacks into `MessageList`. A shared queue that survives the transition to a real conversation would simplify this and address finding 1. `app/chat/new-direct.tsx:27–84,97–105`.

**The brief’s five points**

1. **Privacy — partial.** Membership, mentions and admin restrictions hold up. Timing leaks remain.
2. **Races — largely holds.** Club serialization and ordered locks look sound. No concrete deadlock found.
3. **Draft delivery — fails.** Lost responses can strand queued texts.
4. **Closure — partial.** Database restrictions and rejoining hold up. Open tabs need work.
5. **Counts and keyboard — partial.** DM tally arithmetic looks correct. Focus loss and invalid live sequences remain.

Static review only, restricted to the listed files. No files changed.
