# 0012. Roles: the access part of Stretch #15

- **Status:** accepted, 2026-12-22.
- **Decided by:** Avi chose to add roles and to limit them to access. He accepted the details with plan v5.
- **Drafted by:** Claude Code. **Reviewed by:** GPT ([grilling review](../ai/reviews/2026-12-22-grilling-gpt.md)).

## Context

Without roles, only leaving, club deletion and sign-out cut anyone's access. Removal by an admin is the clearest demonstration of live revocation ([ADR 0007](0007-live-events-ably.md)).

## Decision

- **Roles:** owner, admin, member. The owner can do everything an admin can.
- **Only the owner promotes and demotes.** Admins can remove members, but not the owner or other admins.
- **Admins can** reset the invite link, edit or cancel any meet-up and delete any message, the last two only in channels they're in.
- **Authorization runs inside the write's own transaction**, against the current role and channel membership. A demotion therefore blocks the next write at once. Tokens are revoked only when the change removes a channel.
- **DMs outlive a membership.** When someone is removed or leaves, the other person keeps the conversation, readable, from a "former member". The one who left gets nothing. Conversations must not cascade-delete with a membership.

## Not built

Archiving channels, ownership transfer, and admins managing private channels they aren't in. The last would need an RLS exception that shows private names to non-members. The README says so.

## Consequences

- Roles and removal ship in stage 3a. Meet-up moderation ships with meet-ups, in stage 4.
- The sample data's admins now count as admins.
- **Amended in the stage 4 spec (2026-12-23):** once the organizer has left the channel, anyone in it may edit or cancel the meet-up. Otherwise nobody could free the place in a private channel without an admin until the date has passed.
- **Settled in the stage 3a spec (2026-12-22):** admins may also delete channels, and remove people from channels, they're in. The main channel can't be deleted.
