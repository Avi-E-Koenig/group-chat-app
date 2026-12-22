# 0011. Notifications: three levels, an Activity list, quiet hours

- **Status:** accepted, 2026-12-22.
- **Decided by:** Avi, in the grilling. He accepted the storage and access rules with plan v5.
- **Drafted by:** Claude Code. **Reviewed by:** GPT ([grilling review](../ai/reviews/2026-12-22-grilling-gpt.md)).

## Decision

### What the controls change

Unread badges, mention badges, and an in-app **Activity** list of mentions, thread replies and changes to meet-ups you're going to. No browser alerts, push or sound.

| Level                    | Channel row             | Lights the club's dot                       | Activity                                         |
| ------------------------ | ----------------------- | ------------------------------------------- | ------------------------------------------------ |
| **Everything** (default) | Bold, with a count      | Any unread message                          | Mentions, replies in your threads, your meet-ups |
| **Mentions only**        | Bold, without a count   | A mention, or a reply in a thread you're in | The same                                         |
| **Muted**                | Dimmed, without a count | Only what gets through mute                 | Direct mentions, and changes to your meet-ups    |

- **What gets through mute:** a direct @mention, and a cancellation or a time or place change to a meet-up you're going to. There is no @channel mention, so nobody can shout past a mute.
- **Club mute** beats channel settings: every channel in the club behaves as muted.
- **Defaults:** "everything" in every channel, including the main one and ones you created.

### Quiet hours

- One daily window in the user's own time zone. It may cross midnight, and it follows daylight-saving changes.
- Counts and Activity rows still accumulate, but badges stay hidden until the window ends. Only a cancellation of a meet-up you're going to still shows.
- Others see "quiet until 08:00" in the DM and on the profile, converted to their own time.
- It is computed on read, with no cron job. An open tab sets one local timer for the boundary, so its badges come back on time.

### Where people find them

The level is in the channel header, club mute in the club menu, and one settings page lists every override plus quiet hours.

### Storage and access

- Notification rows are written **in the same transaction** as the event, keyed by (recipient, event) so a retry can't duplicate them. They hold references, never message text.
- The level is applied when the row is written; quiet hours when it is shown.
- **Every read re-checks access to the source.** Being the recipient isn't enough: someone who has left a private channel loses its old Activity rows, mentions and counts too, and the client purges its cached copies.
- **Edits:** someone already mentioned isn't notified again; someone newly added is, once. Removing the mention or deleting the message removes the notification.

## Consequences

- Rows are recorded from stage 2 (mentions) and stage 4 (threads, meet-ups). The Activity list and the controls ship in stage 5.
- A sender's transaction writes rows that belong to other people, so the RLS insert path needs care. The stage 2 spec settles it.
- GPT suggested keeping counts visible on muted channels, citing Core #5. Rejected: the spec's notification challenge names unread badges as something the controls may change.
- GPT suggested cutting the public "quiet until" text. Rejected: Avi chose it, and the spec asks how others would know.
