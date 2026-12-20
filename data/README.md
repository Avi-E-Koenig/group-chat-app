# Sample Data: Clubs, Conversations and the Guest Script

`sample-clubs.schema.json` and `guest-script.schema.json` define every field. If you add fields, add them to the schema too. This file covers what the schemas can't: the clubs, the conventions, the times and the script.

## The clubs

The guest lands in Lockside Runners, which has the most history. The other three each have a full main channel, a meet-up and unread messages.

| Club | People | Channels | Next meet-up |
|------|---------|----------|--------------|
| **Lockside Runners** (run club) | 12 | #thursday-run, #race-day, #routes, #kit-swap, #committee (private) | Tonight at 19:00. Also a race on Sunday and a canceled kit swap |
| **The Couch Co-op** (gaming crew) | 6 | #squad-night, #clips, #looking-for-group, #patch-notes, #admins (private) | Tomorrow at 21:00 |
| **The Late Returns** (book club) | 7 | #this-month, #spoilers-ch-1-12, #next-pick, #meetup, #organizers (private) | 25 November |
| **Back Row** (film club) | 9 | #friday-film, #next-pick, #reviews, #off-topic, #committee (private) | 13 November |

Each club also has an agent member (Pacer, Lobby, Bookmark and Projectionist), needed only for the "Agents in the Chat" differentiator. If you're not building it, skip these when you load or seed the data:

- users with `isAgent: true`, club members with the role `agent`, and agent ids in channels' `memberIds`
- messages written by an agent, the DMs with an agent (`dm_*_pacer`, `dm_*_lobby`, `dm_*_bookmark`, `dm_*_projectionist`) and their `readState` rows
- the four messages that ask an agent a question (they mention `<@agent_…>`)
- in the guest script, every event whose `userId` or author is an agent, the `agentReply`, Hattie's question to Pacer at 62 seconds, and Dele's reaction to it at 74 seconds

## Conventions

- **IDs are opaque.** Order messages by `createdAt`, never by `id`.
- **Member counts are people only, without the guest or the agent.** A club's `members` list also holds the guest and its agent.
- **`admin` is a Stretch role** (#15). Until you build it, treat admins as members.
- **Mentions are tokens.** `<@u_fran>` is a user, `<@guest>` whoever is browsing as the guest, and `<#ch_run_routes>` a channel. Render them as names, including inside an `agentAction`'s `description`, with a lock on a private channel. A private channel the viewer isn't in arrives as a nameless stub and renders as a locked "private channel". Only a token with no record in the data renders as "deleted channel" or "former member", never as the raw token. Search the rendered text, not the raw `body`, or "run" matches every `<#ch_run_…>`, and index a private channel's mention as "private channel".
- **Emoji are Unicode characters**, in bodies and reactions.
- **Line breaks matter.** A few messages use `\n`. Markdown is the Rich Text stretch feature.
- **Avatars.** Generate each person's from its `avatarSeed` with DiceBear, from `https://api.dicebear.com/9.x/notionists/svg?seed=<avatarSeed>&backgroundColor=cfe0e8,d9e6dc,ead7cf,f3e7b8` or locally with `npm i @dicebear/core@9 @dicebear/notionists@9` (about 400 KB, so load it lazily). Keep the `backgroundColor` tiles: the drawings are black line art on transparent. Agents show their club's agent mark. If you choose another style, change `DESIGN.md` too.
- **Images** have `width`, `height` and `alt`. Reserve the space before they load.

## Times

Everything happened around `now`: Thursday 5 November 2026, 18:15 in London, 45 minutes before the run. Loaded as it is, everything looks months old.

**Rebase the times when the guest arrives.** Add the difference between `now` and the real current time to every `createdAt`, `editedAt`, `startsAt`, `lastReadAt` and `clearAt`. The run is then always in 45 minutes and the newest messages always minutes old. Use this for guest mode and on the frontend-only path.

The clock times and weekdays move, but the message text doesn't, so a guest arriving at 10:00 sees a run at 10:45 while the chat talks about tonight and Bonfire Night. The pinned route, the meet-up details, the newest messages in #thursday-run and the script avoid clock times and weekdays. For the rest, accept it in a demo, or template the lines that bother you from the meet-up's `startsAt`.

To keep the clock times instead, shift by whole days in `Europe/London` time, to the latest day that keeps `now` in the past. The run is then over unless you arrive between 18:15 and 19:00, so use it to seed a development database, not for guest mode.

## What the guest sees on arrival

The guest is in every channel except Back Row's #committee, whose messages are in the data and must never reach the guest. Strip the channels the guest isn't in to a nameless stub (`id` and `isPrivate: true`), and drop their messages, before the data gets to the browser (at build time, or in the route that serves it). Hiding them in the view isn't enough: the bundle and the network tab show them. Ollie's `m_0173` mentions it.

Thread replies don't count toward a channel's unread total here; whether they should is part of the threading design challenge. Until you build threads (stage 4), leave replies out of the channel and its counts.

## Edge cases in the data

- Grouping: Becky at 17:07 and 17:08 today in #thursday-run
- Edited messages: four, including Fran's route (`m_0025`)
- Threads: eight, the longest Kofi's in #squad-night (`m_0070`)
- A long message with a list: Fran's routes (`m_0049`)
- A long name: Ama Owusu-Fairweather in The Couch Co-op
- A link with its stored `linkPreview`: Becky's course map (`m_0172`). Its `.example` address doesn't resolve
- Mentions of a private channel: #committee from #routes, and Back Row's #committee from #friday-film (`m_0173`)
- Meet-up states: soon (run), tomorrow (gaming), next week (film), weeks away (book), canceled (#kit-swap), none (most channels)
- Presence: online, away and offline, including Nadia, away, in the guest's DMs
- Custom status that clears: Becky's at 23:00 tonight, Ines's after Sunday's race

## The guest script

`guest-script.json` starts in `startClubId` and `startChannelId`, and each event fires `at` seconds after the guest arrives, over about two and a half minutes. Its schema describes each event type. Two people type at once near the end, for your "A and B are typing…" line. Typing with a `parentId` shows in that thread, not on the channel's typing line. An `agentReply`'s finished body is its chunks joined together.

1. Events in other channels and clubs behave like real ones: they mark the club in the switcher, bump the channel's count, and don't scroll the guest away.
2. Pause the timeline while the tab is hidden, and resume it when the guest comes back.
3. Play it once per visit. Anything the guest posts disappears when they leave. On the frontend-only path it plays once in all, resumes after a reload, and what you post persists (`spec/frontend-only.md` has the details).

## For development and testing

Use the data to seed a local database as well as guest mode. Its members have no sign-ins, so seed them as profiles not tied to an auth account, or your messages lose their authors. Map `guest` to one of your test accounts, or drop its memberships, DMs and read state. Generate your own invite codes: the sample ones are public. Shift the times as "Times" describes. To check that a channel with thousands of messages stays smooth, generate more in the same shape.
