# GPT review: mentions and notifications (#34)

- **Date:** 2026-12-22 · **Reviewer:** GPT via Codex CLI, read-only, through the watchdog wrapper (50 s).
- **Question:** forged or leaked mentions, private names, and migration safety. Line numbers refer to the version GPT read.

It found the notification access sound: who gets one, who can read one, and that the app can't write one.

Accepted:

- **A count could return after losing access**, from a request that was already running. Its answer now leaves that channel out.
- **Channels you haven't joined** are sent with their id and name only.

Not changed:

- **Editing inside a chosen private channel's name turns it into plain text**, which then says the name. The field shows exactly that text before it is sent, and anyone who knows a name can type it.
- **Pasting a raw token mentions that person.** It does no more than choosing the name does, and the database still notifies members only.
- **Replacing a chosen name with the same name** keeps the mention. The text reads the same either way.
- **A partial read can show "@1" until the server answers**, a moment later.
- **Deleting a message must delete its notifications:** part of #35.
- Migrations run in one transaction, so replacing `access.unread` has no gap.

## Review (verbatim)

### Bugs and risks

- **High — private channel name disclosure.** Pick `#secret` in a public channel, then edit one character inside it. The draft drops the token and sends the visible name as plain text. Consider atomic deletion for private mentions. `lib/domain/draft.ts:26-42,59-67`
- **Raw tokens bypass suggestions.** Pasting `<@id>` triggers a real notification without choosing anyone. Decide whether literals should be escaped. `lib/domain/draft.ts:35-42`, `drizzle/0006_mentions.sql:37-38`
- **Forged visual mentions.** A manually supplied token resolves against all visible profiles, including other clubmates outside the channel. It looks genuine even though no notification fires. `lib/domain/body.ts:16`, `lib/db/clubs.ts:36-38`
- **Draft ambiguity.** Replacing a selected mention with identical plain text preserves its token because the common-prefix comparison sees no change. The sender can unknowingly ping someone. `lib/domain/draft.ts:18-29`
- **Stale badge after revocation.** `drop()` removes the row but an in-flight fetch can restore it before the subsequent refresh succeeds. Invalidate that response or track denied channels. `lib/source/unread.ts:77-85,160-163`
- **Partial reads temporarily overcount mentions.** Reading the sole mention while ordinary unread messages remain keeps `@1` until refresh succeeds. `lib/source/unread.ts:48-52,109-114`
- **Next ticket:** soft-deleted messages stop counting as unread but their notifications still count. Remove notifications transactionally on deletion. `drizzle/0006_mentions.sql:77-87`
- **Notification authorization looks sound.** Recipient and membership checks, author exclusion, deduplication, restricted execution and recipient-only RLS cover direct forgery and outsider delivery. `drizzle/0006_mentions.sql:19-39,55-65,96-98`

### Simplifications

- Return only ID and name for unjoined public channels. Their topics and rosters serve no suggestion requirement. `lib/db/clubs.ts:40-59`
- Keep the textarea and range model. Add regression tests for identical replacements, pasted tokens and private-name edits before considering a rich-text editor.
- Keep deriving badge counts from read positions. Avoid separate notification read flags.

### Open decisions

1. **No new private-channel leak in `readClub`.** RLS limits both channels and their rosters to joined or club-public conversations. Public rosters are newly delivered but already authorized. `drizzle/0001_access.sql:113-121`
2. **Safe if migration DDL is transactional.** The previous caller explicitly projects four unchanged columns (`HEAD~1:lib/db/messages.ts:94-100`). Verify transaction wrapping, otherwise the drop/recreate and privilege windows are unsafe. `drizzle/0006_mentions.sql:69-98`
3. **No, not immediately in every case.** Full reads clear locally, partial reads require server reconciliation, and failed saves can leave counts stale across devices. `lib/source/unread.ts:43-52,102-122,165-172`

Static review only. No files modified.
