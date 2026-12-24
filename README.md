# Usuals: Avi E. Koenig

A real-time messaging app for clubs of friends, with channels, threads, reactions, photos, presence and the next meet-up.

- **Try it as a guest, no account needed:** [usuals.avi-koenig.dev/guest](https://usuals.avi-koenig.dev/guest)
- **Live site:** [usuals.avi-koenig.dev](https://usuals.avi-koenig.dev)
- **Challenge:** [Group chat app on Frontend Mentor](https://www.frontendmentor.io/challenges/group-chat-app) (Guru, product challenge)
- **Path:** full-stack
- **My solution:** [Usuals on Frontend Mentor](https://www.frontendmentor.io/solutions/usuals-real-time-group-chat-with-nextjs-postgres-rls-and-ably-u7ZQ_wxmVQ)

![A club in Usuals: its channels, the next meet-up and a conversation](./screenshot.png)

## Overview

Usuals gives a group of friends one place for their club: channels, private conversations, and the next time they meet, always at the top. Messages, reactions, typing, presence and RSVPs arrive without a refresh, and a dropped connection catches up without gaps or doubles.

Guests get the whole app with four sample clubs, where a script plays the other members. It runs in their browser and nothing they do is saved.

### Tech stack

| Layer          | Technology                                                           |
| -------------- | -------------------------------------------------------------------- |
| Framework      | Next.js 16 (App Router), React 19, TypeScript                        |
| Database       | Postgres 18 on Neon, with row-level security; Drizzle                |
| Authentication | Better Auth: email with a confirmed address, Google, GitHub, Discord |
| Real-time      | Ably, for hints only: the content always comes from Postgres         |
| Link previews  | My own fetcher on the server, which refuses private addresses        |
| File storage   | Neon Object Storage, a private S3-compatible bucket                  |
| Hosting        | Vercel, in Frankfurt beside the database                             |
| Styling        | Tailwind CSS 4 on the challenge's design tokens, Radix primitives    |
| Tests          | Vitest, fast-check, Playwright, axe                                  |

### What it covers

| Asked for                  | In Usuals                                                                                                                     |
| -------------------------- | ----------------------------------------------------------------------------------------------------------------------------- |
| Accounts and profiles      | Email with a confirmed address, Google, GitHub or Discord; a name and an avatar                                               |
| Clubs                      | Start one, share an invite link, switch between several                                                                       |
| Channels                   | Public and private; a private one leaves no trace for anyone outside it                                                       |
| Real-time messaging        | Sends at once, retries, and catches up after a dropped connection                                                             |
| Unread messages            | Counts, mentions and a "New" line, the same on every device                                                                   |
| Next meet-up               | Date, place, countdown and who is going                                                                                       |
| Direct messages            | Between two people in the same club                                                                                           |
| Reactions                  | Any emoji, live for everyone                                                                                                  |
| Presence and typing        | Online, away or offline; up to three names typing                                                                             |
| Search                     | Messages, channels and people, from one dialog; only what you may see                                                         |
| Photos                     | Up to four in a message, with progress ([ADR 0009](docs/adr/0009-photo-storage.md))                                           |
| Link previews              | A card for a message's first link ([ADR 0005](docs/adr/0005-preview-images-copied.md))                                        |
| Landing page and guests    | [The page](https://usuals.avi-koenig.dev) and [four sample clubs](https://usuals.avi-koenig.dev/guest) that run by themselves |
| Three to design yourself   | [Threads](#threads), [navigation](#moving-between-clubs-and-channels), [notifications](#notifications)                        |
| Extra: roles, edit, delete | Owner, admin and member ([ADR 0012](docs/adr/0012-roles-and-access.md)); your own messages can be changed or deleted          |

## How this was built

I built this with two AI models, and the repo records who did what:

- **I decided:** scope, architecture, product trade-offs, and what gets merged.
- **Claude Code** drafted the plans and wrote the code, tests and docs.
- **GPT** (through the Codex CLI) reviewed plans and changes, read-only.

[`docs/ai/`](docs/ai/README.md) has a dated [log](docs/ai/log.md) of requests and decisions, and every [GPT review](docs/ai/reviews/) with what was done about it. Lasting decisions are in [`docs/adr/`](docs/adr/README.md), each naming who decided.

## Design decisions

### Threads

**The problem:** a busy channel braids several conversations into one.

**The approach:** side threads. Replies branch off a message and stay out of the channel. The message shows how many there are, who wrote and when, updated live. A thread is a fourth column on wide screens, a panel over the conversation on smaller ones, and a screen of its own on phones. Unread replies are counted apart from the channel's, and only for people in the thread: its author, whoever replied, and whoever was mentioned.

**Why:** quoted replies keep everything in view, but a busy channel still braids. Showing replies in both places makes unread counts and edits ambiguous. Topics are tidy, but cost effort on every message.

**The trade-off:** a thread is easier to miss than a message. So the channel has a row that leads to unread replies. There is no way to follow or leave a single thread. Spoilers get no feature of their own either: a channel for them does the job. ([ADR 0010](docs/adr/0010-side-threads.md))

### Moving between clubs and channels

**The problem:** several clubs, each with channels and private conversations, on a screen as narrow as 320px.

**The approach:** clubs are a column of crests, each with its next meet-up below it. Channels keep a fixed order, so people find them by place, and an Unread filter shows only what is new. Each club opens where you last were. On phones it is a list, then a conversation, with the unread count on the back button. Ctrl/Cmd+K jumps to any club, channel or person, and searches messages.

**Why:** a list that sorts itself by activity moves under your finger.

**The trade-off:** in a long list, something new can be out of sight. The filter and the jump dialog are there for that.

### Notifications

**The problem:** a chat has to be quiet without people missing what is meant for them.

**The approach:** three levels per channel (everything, mentions only, muted), muting a whole club, and daily quiet hours. An Activity page lists what was about you, from all your clubs. A direct mention, or a change to a meet-up you're going to, gets through a mute. There is no way to mention everyone, so nobody can shout past it.

**Why:** the level decides what counts, and quiet hours only when it shows. Nothing is lost overnight, and it all shows again in the morning.

**The trade-off:** everything stays inside the app. There are no push notifications, browser alerts or sounds. ([ADR 0011](docs/adr/0011-notifications.md))

### Design system

I kept the challenge's [`DESIGN.md`](DESIGN.md) and its tokens, and extended it with what it left open, such as threads, search results, the photo viewer, link cards, notification controls and the landing page. The tokens in `starter/` are unchanged. There is no dark mode: the tokens for it exist, but nothing switches them on.

### Other choices

- **Meet-up:** always under the channel's header, with one button to say you're going. Someone in another time zone sees their own time next to the club's.
- **Message actions:** a small bar on hover or keyboard focus, and a sheet after holding a message on a touch screen.
- **Presence:** a dot, a ring or nothing, so it never depends on color alone.
- **Roles:** owner, admin and member. An admin sees nothing of a private channel they aren't in, not even its name. ([ADR 0012](docs/adr/0012-roles-and-access.md))
- **Landing page:** its picture of the app is made of real page elements, not a screenshot, so it stays sharp and loads fast.

## Technical decisions

How a message travels:

```mermaid
sequenceDiagram
  accTitle: How a message travels from Ann to Ben
  accDescr: Ann's browser shows the message at once and sends it to the server. The server stores it in Postgres with the channel's next number, then publishes a hint without content through Ably. Ben's browser gets the hint and fetches the message from the server, which checks access again.
  participant A as Ann's browser
  participant S as Server
  participant P as Postgres
  participant L as Ably
  participant B as Ben's browser
  A->>A: show it as "Sending…"
  A->>S: message, with an id made in the browser
  S->>P: store it with the channel's next number
  P-->>S: number 42
  S-->>A: stored
  S->>L: hint: channel, number 42
  L-->>B: hint
  B->>S: what came after 41?
  S->>P: read, as Ben
  P-->>S: only what Ben may see
  S-->>B: message 42
```

- **Real-time transport and hosting:** Ably carries hints without content ("number 42 exists"), and the browser fetches the message from Postgres, where access is checked. A leaked hint shows activity, never words. The price is one more request per message. ([ADR 0007](docs/adr/0007-live-events-ably.md))
- **Optimistic sends:** the browser gives each message an id before sending. The stored message keeps it, so the answer, a copy fetched after a hint and a retry all merge into one message in one place.
- **Reconnect and replay:** each channel numbers its messages without gaps, inside the transaction that stores them. After a dropped connection the browser asks for everything after its last number, and a missing number shows that something is missing. Random tests with drops, repeats and reordering check that nothing is lost or doubled. ([ADR 0003](docs/adr/0003-message-ordering.md))
- **Privacy:** row-level security applies to every query, because the app's database role doesn't own the tables. The person is set for one transaction only, and without one, nothing is found. Messages, search, mentions, counts, photos and live tokens all go by the same membership. Losing access also revokes the live connection. ([ADR 0008](docs/adr/0008-database-access-rls.md))
- **Read state:** one position per person and channel, which only moves forward, and one per thread. Counts are worked out from it. The app itself can't read anyone else's position.
- **Meet-up times:** stored as the time on the clock plus its time zone. The moment is worked out on every read, so "tonight" and the countdown stay right when the clocks change.
- **Guest mode:** members and guests use the same interface, behind one `ChatSource`. For guests it is a store in the browser: the script writes to it and then sends the same hints, so its messages take the same path as real ones. Guests never reach the database or the storage, and the private channel of the sample film club, which a guest isn't in, is removed on the server.
- **Link previews:** the server looks up the address itself, refuses private ones, connects only to the address it checked, and repeats that for every redirect. Pages are cached for up to 30 days. Images are copied, so the other site never sees who reads the message. ([ADR 0005](docs/adr/0005-preview-images-copied.md))
- **Photos:** uploaded straight to the bucket, then copied to where no browser can write, and only the copy is checked and used. Links to them last 60 seconds. ([ADR 0009](docs/adr/0009-photo-storage.md))

**What I tried to break:** reading a private channel by URL, through the API and through Ably as someone who isn't in it; publishing a false hint; keeping a live token after being removed; swapping an uploaded file after its check; previewing links that redirect to private addresses; and reusing one database connection for many people. The tests keep trying most of these on every release.

## Development journey

### From the first plan to the final one

The first plan was Next.js with Supabase, which would have covered database, sign-in, live updates and storage. Its free plan was already full, so each part got its own replacement. A one-day test came first, for the three riskiest: keeping people apart on a shared database connection, cutting off a live connection, and uploading from the browser. All three passed, and each turned up something the plan didn't know. ([Results](docs/spikes/2026-12-20-backend-proof.md))

### What was reconsidered

- **Loading older messages by time** could skip one of two sent in the same millisecond. They now load by number.
- **Checking a photo and then copying it** left a moment to swap the file. Now the copy is checked.
- **A password at sign-up** would have let a stranger register your address with theirs, and your click on "confirm" would have switched it on. You now choose the password through the emailed link.

### What went wrong on the way

- **Weak random tests:** the tests behind "nothing lost or doubled" ran about five steps each, because the library keeps lists short by default. At 80 steps they found a real mistake.
- **Tests that cost money:** Ably charges by monthly user, and the tests made new accounts in every run, which used up the free plan. They now share six, and the test server refuses to connect anyone else.
- **Logs that knew too much:** when a query failed, the log got what people had typed. It now gets the error without the values.

### Stages

| Stage | Focus                                                                                    |
| ----- | ---------------------------------------------------------------------------------------- |
| 0     | Plan, decisions, and the test of the three riskiest parts                                |
| 1     | One channel, live, for two accounts and for guests, on the final address                 |
| 2     | Unread counts, mentions, editing and deleting, reconnecting                              |
| 3     | Several clubs, channels, roles, direct messages, sign-up by email, finding your way      |
| 4     | Reactions, meet-ups, presence, threads                                                   |
| 5     | Photos, link previews, search, notifications; signing in with Google, GitHub and Discord |
| 6     | Landing page, guest arrival, phones, speed in long channels                              |

## Differentiator: tests with several people

Browser tests play two people at once. They see each other's messages, typing, reactions, replies and meet-ups arrive, go offline, send, and come back with nothing lost or doubled. Others remove someone from a channel while they watch, and check that a stranger gets nothing. The same tests run on every pull request that touches the app, and again before every release, against the real Ably.

There are no visual regression tests, which the challenge also suggests here.

## Working together, by Claude

_Avi asked me, Claude Code, to write this part and the ratings below. The opinions are mine; the facts are in the [log](docs/ai/log.md)._

### What worked

- **Decisions before code.** Avi answered the open questions of each stage before I built it, so I rarely had to guess what the product should do.
- **A second model that disagrees.** GPT found mistakes I had read past, some of them in my fixes for its earlier findings. I checked its claims against the code too, and turned some down with reasons.
- **Trying it for real.** Random tests, two browsers side by side and the live site each found something that reading the code hadn't.

### Where Avi pushed back

- **On cost:** the plan rested on Supabase. Avi wouldn't pay for a demo and named Neon, which led to a different design for live updates and access.
- **On scope:** I recommended editing and deleting as the only extra feature. Avi added roles, and removing someone while they watch became one of the strongest tests here.
- **On silence:** GPT's reviews had hung several times, and neither of us models noticed. Avi did. Every review has run under a watchdog since.

### What I'd do differently

- **Count what tests cost from the first day.** My tests used up a month of Ably's free users before I looked.
- **Distrust a green result sooner.** The random tests passed for two stages while checking far less than I had reported.
- **Put the browser tests on two machines earlier.** Everyone waited for them on every change.

### What surprised me

The hard part of a chat isn't sending a message. It is everything that happens at the same moment: an answer that arrives after access was lost, a reply that beats its own thread to the screen, a token made one second before midnight on the last day of the month. Most of the serious bugs were two correct things in the wrong order.

What I like best is that a guest's scripted club and a real one run through the same code. When the sample club feels alive, that is the real app working.

## Self-assessment, by Claude

| Category                    | Rating | Notes                                                                                   |
| --------------------------- | ------ | --------------------------------------------------------------------------------------- |
| Works for real users        | 4/5    | Live, with open sign-up, but no real club has used it yet                               |
| Real-time experience        | 4/5    | Arrives in under a second and catches up; a silent cut took 39 seconds to be noticed    |
| Design-it-yourself features | 4/5    | Threads, navigation and notifications fit together; single threads can't be followed    |
| Design quality              | 4/5    | Close to the design system throughout; no dark mode                                     |
| Responsive design           | 4/5    | Checked from 320 to 1440px, but in a browser's phone sizes, not yet on a real phone     |
| Performance                 | 4/5    | Fast, also in long channels; the guest view on a slow phone still loads a lot of code   |
| Accessibility               | 3/5    | Keyboard and automated checks pass; nobody has tried it with a screen reader yet        |
| Edge case handling          | 5/5    | Where most of the work went                                                             |
| Code quality                | 4/5    | One interface for guests and members, well tested; some chat components are large       |
| Landing page                | 4/5    | Shows the real thing and loads fast                                                     |
| Guest experience            | 4/5    | The whole app without an account; the first message takes a few seconds on a slow phone |

## Lighthouse

Measured on the live site on 24 December 2026, with [`scripts/speed.mjs`](scripts/speed.mjs):

| Category                 | Landing page, phone | Landing page, desktop | Guest URL, phone | Guest URL, desktop |
| ------------------------ | ------------------- | --------------------- | ---------------- | ------------------ |
| Performance              | 100                 | 100                   | 98               | 100                |
| Accessibility            | 100                 | 100                   | 100              | 100                |
| Best practices           | 100                 | 100                   | 100              | 100                |
| Largest Contentful Paint | 0.96 s              | 0.3 s                 | 2.26 s           | 0.49 s             |

With 500 messages in the channel and the processor slowed four times, a sent message shows after 54 ms.

## Accessibility

- **Keyboard only:** every feature, with visible focus. The message list is one Tab stop with arrow keys inside, and Escape goes back to the message field.
- **Automated:** axe runs in the browser tests, at phone and desktop sizes.
- **320px wide:** nothing scrolls sideways.
- **Announcements:** new messages are read out from a separate live region.
- **Reduced motion:** respected.

## Known limitations

- No push notifications, and no installing the app or using it offline.
- No dark mode.
- A removed member's link to a photo works for up to 60 more seconds.
- The live service counts people by month, and its free plan has 500 from January 2027. So the app stops taking new accounts at 400 and connecting new people at 480 (900 and 980 before then). Beyond that, messages show up after coming back to the tab. ([ADR 0014](docs/adr/0014-live-user-limit.md))
- An account belongs to the way it was made. The same address can't also sign in with another provider.
- No handing over ownership of a club, no archiving of channels, no group conversations outside channels.

## Continued development

What would come next, in this order:

1. **Try it for real:** on phones, with a screen reader, and with a club that uses it for a month.
2. **Following a single thread,** and leaving one.
3. **Dark mode.** The tokens for it exist.
4. **Visual regression tests,** so a change in one place can't quietly move another.
5. **Splitting `createChatSource`,** which coordinates drafts, presence, unread counts and photos in one place.

## Running locally

Needs Node 24, pnpm and Docker.

```bash
git clone https://github.com/Avi-E-Koenig/group-chat-app.git
cd group-chat-app
pnpm install
pnpm db:up

export OWNER_DATABASE_URL=postgresql://postgres:postgres@127.0.0.1:54329/postgres
export AUTH_DATABASE_URL=postgresql://usuals_auth:local-auth@127.0.0.1:54329/postgres
APP_DB_PASSWORD=local-app AUTH_DB_PASSWORD=local-auth pnpm db:migrate
DEMO_PASSWORD=local-demo-password pnpm db:seed

cat > .env.local <<ENV
APP_DATABASE_URL=postgresql://usuals_app:local-app@127.0.0.1:54329/postgres
AUTH_DATABASE_URL=$AUTH_DATABASE_URL
BETTER_AUTH_SECRET=$(openssl rand -base64 32)
BETTER_AUTH_URL=http://localhost:3000
ENV
pnpm dev
```

Then open `/guest`, or sign in as `avery@usuals.example` with the password above. Without an Ably key, messages from others show up after coming back to the tab.

| Command                        | What it does                                          |
| ------------------------------ | ----------------------------------------------------- |
| `pnpm test`                    | Unit tests                                            |
| `pnpm test:db`                 | Database and access tests, against the local Postgres |
| `pnpm build && pnpm e2e`       | Browser tests                                         |
| `pnpm lint`, `pnpm typecheck`  | Checks                                                |
| `node scripts/speed.mjs <url>` | Lighthouse, and a channel with 500 messages           |

### Environment variables

Only the first four are needed. The rest switch things on; [`.env.example`](.env.example) explains each.

| Variable                                                                               | For                                 |
| -------------------------------------------------------------------------------------- | ----------------------------------- |
| `APP_DATABASE_URL`                                                                     | The app's database role             |
| `AUTH_DATABASE_URL`                                                                    | The sign-in database role           |
| `BETTER_AUTH_SECRET`                                                                   | Signing sessions                    |
| `BETTER_AUTH_URL`                                                                      | The site's own address              |
| `ABLY_API_KEY`                                                                         | Live updates                        |
| `SIGN_UP_OPEN`, `SMTP_*`, `EMAIL_FROM`                                                 | New accounts and new passwords      |
| `ALERT_EMAIL`                                                                          | A warning before the monthly limit  |
| `GOOGLE_*`, `GITHUB_*`, `DISCORD_*`                                                    | Signing in with each                |
| `PHOTOS_ON`, `LINK_PREVIEWS_ON`, `STORAGE_*`                                           | Photos and link previews            |
| `CRON_SECRET`                                                                          | Scheduled clean-up                  |
| `OWNER_DATABASE_URL`, `APP_DB_PASSWORD`, `AUTH_DB_PASSWORD`, `DEMO_PASSWORD`, `NEON_*` | Scripts only, never the running app |

## Credits

Built as a [Frontend Mentor Product Challenge](https://www.frontendmentor.io). The photos in the guest experience ([`public/photos/`](public/photos/)) are from Unsplash, made smaller and used under the [Unsplash License](https://unsplash.com/license). The number in each file's name is the one in its address on images.unsplash.com.
