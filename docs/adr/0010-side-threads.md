# 0010. Threads: side threads, one channel sequence, participants-only unread

- **Status:** accepted, 2026-12-22.
- **Decided by:** Avi, in the grilling (side threads, participants only, no spoiler feature). He accepted the sequence and read-position design with plan v5.
- **Drafted by:** Claude Code. **Reviewed by:** GPT ([grilling review](../ai/reviews/2026-12-22-grilling-gpt.md)).

## Context

Threading is one of the challenge's three open design problems. The sample data gives each reply a `parentId`. Options: side threads, quoted replies in the flow, a hybrid of the two, or a topic on every message.

## Decision

- **Side threads.** Replies branch off a message and don't appear in the channel. The parent shows the reply count, faces and last reply time, updated live for everyone in the channel, so a busy thread stays visible.
- **Layout:** a fourth column on wide screens, an overlay on narrower ones, a full screen with its own URL on phones.
- **Replies share the channel's `seq`** ([ADR 0003](0003-message-ordering.md)). The client consumes every seq first and only then splits channel messages from replies. Dropping replies earlier would look like a gap and trigger endless refetches.
- **Unread is a count of eligible rows after the read position**, never `latest − last_read`. Replies, own messages and tombstones don't count toward the channel.
- **Who hears about a reply:** the parent's author, anyone who replied, and anyone @mentioned in the thread. They get a mark on the thread, and a separate thread count on the channel.
- **Thread read position** is stored per person and thread. It starts at the moment someone becomes a participant, so older replies don't arrive as unread. Reading the channel never clears a thread's unread replies or mentions.
- **Deleting a parent** keeps its replies under a "deleted" marker.
- **Typing in a thread** adds an optional `parentId` to the typing payload. This amends [ADR 0007](0007-live-events-ably.md), where the payload was only the user ID.

## Why not the others

- **Quoted replies** keep everything visible, but a busy channel still braids.
- **Hybrid** puts one message in two places, which complicates unread counts, edits and deletes.
- **Topics** are the tidiest, but cost effort on every message and fit the sample data poorly.

## Consequences

- Side threads can feel like Slack. The club colors and the meet-up carry the product's identity.
- Spoilers get no feature of their own: a dedicated channel (the book club has `#spoilers-ch-1-12`) is the answer, explained in the README.
- No following or unfollowing a thread (Stretch #18). Muting the channel is the way out.
