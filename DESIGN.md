---
version: alpha
name: Usuals
description: Real-time messaging for clubs of friends. One shared product, with every club's own colors and crest inside it.
colors:
  primary: "{colors.club}"
  club: "#1E4A36"
  accent: "#FFD60A"
  shell: "#121417"
  shell-line: "#2A2E34"
  shell-text: "#E4E7EB"
  shell-muted: "#9BA1A9"
  presence: "#4ADE80"
  danger: "#C2362B"
  danger-tint: "#FFF4F2"
  ground: "#FFFFFF"
  card: "#EDF6F1"
  rule: "#E0E9E4"
  rule-strong: "#CAD8D0"
  rule-control: "#77847D"
  ink: "#121E18"
  ink-2: "#44514A"
  ink-3: "#5B6760"
  club-ink: "#1E4A36"
  club-deep: "#113E2B"
  club-active: "#2D5B45"
  on-club: "#FFFFFF"
  on-club-muted: "#C2D7CB"
  on-accent: "#121E18"
  mention: "#FAEDBD"
typography:
  display-2xs:
    fontFamily: Antonio
    fontSize: 0.6875rem
    fontWeight: 600
    lineHeight: 1
    letterSpacing: 0.06em
  display-xs:
    fontFamily: Antonio
    fontSize: 0.875rem
    fontWeight: 600
    lineHeight: 1
    letterSpacing: 0.06em
  display-sm:
    fontFamily: Antonio
    fontSize: 1.0625rem
    fontWeight: 600
    lineHeight: 1
    letterSpacing: 0.02em
  display-md:
    fontFamily: Antonio
    fontSize: 1.375rem
    fontWeight: 600
    lineHeight: 1.1
    letterSpacing: 0.01em
  display-lg:
    fontFamily: Antonio
    fontSize: 2.125rem
    fontWeight: 700
    lineHeight: 1
  display-xl:
    fontFamily: Antonio
    fontSize: 3.5rem
    fontWeight: 700
    lineHeight: 1
  display-2xl:
    fontFamily: Antonio
    fontSize: 5rem
    fontWeight: 700
    lineHeight: 0.95
  text-xs:
    fontFamily: Albert Sans
    fontSize: 0.8125rem
    fontWeight: 400
    lineHeight: 1.3
  text-xs-strong:
    fontFamily: Albert Sans
    fontSize: 0.8125rem
    fontWeight: 600
    lineHeight: 1
  text-sm:
    fontFamily: Albert Sans
    fontSize: 0.875rem
    fontWeight: 400
    lineHeight: 1.4
  text-sm-strong:
    fontFamily: Albert Sans
    fontSize: 0.875rem
    fontWeight: 600
    lineHeight: 1
  text-base:
    fontFamily: Albert Sans
    fontSize: 1rem
    fontWeight: 400
    lineHeight: 1.55
  text-base-strong:
    fontFamily: Albert Sans
    fontSize: 1rem
    fontWeight: 700
    lineHeight: 1.3
  text-lg:
    fontFamily: Albert Sans
    fontSize: 1.25rem
    fontWeight: 600
    lineHeight: 1.3
rounded:
  xs: 0.375rem
  sm: 0.5rem
  md: 0.625rem
  lg: 0.75rem
  xl: 1.125rem
  full: 9999rem
spacing:
  "1": 0.25rem
  "2": 0.5rem
  "3": 0.75rem
  "4": 1rem
  "5": 1.25rem
  "6": 1.5rem
  "8": 2rem
  "10": 2.5rem
  "12": 3rem
  "16": 4rem
  "20": 5rem
components:
  switcher:
    backgroundColor: "{colors.shell}"
    textColor: "{colors.shell-muted}"
    width: 4.75rem
  switcher-divider:
    backgroundColor: "{colors.shell-line}"
    height: 1px
  switcher-label:
    backgroundColor: "{colors.shell}"
    textColor: "{colors.shell-muted}"
    typography: "{typography.display-2xs}"
  switcher-label-current:
    backgroundColor: "{colors.shell}"
    textColor: "{colors.accent}"
    typography: "{typography.display-2xs}"
  club-crest-tile:
    backgroundColor: "{colors.club}"
    rounded: "{rounded.lg}"
    size: 2.75rem
  channel-list:
    backgroundColor: "{colors.club}"
    textColor: "{colors.on-club-muted}"
    typography: "{typography.text-sm}"
    width: 17rem
  channel-list-crest:
    backgroundColor: "{colors.accent}"
    textColor: "{colors.club}"
    rounded: "{rounded.md}"
    size: 2.5rem
  channel-row-unread:
    backgroundColor: "{colors.club}"
    textColor: "{colors.on-club}"
    typography: "{typography.text-sm-strong}"
    rounded: "{rounded.sm}"
    height: 2rem
  channel-row-current:
    backgroundColor: "{colors.club-active}"
    textColor: "{colors.on-club}"
    typography: "{typography.text-sm-strong}"
    rounded: "{rounded.sm}"
    height: 2rem
  channel-search:
    backgroundColor: "{colors.club-deep}"
    textColor: "{colors.on-club-muted}"
    rounded: "{rounded.sm}"
    height: 2.25rem
  badge:
    backgroundColor: "{colors.accent}"
    textColor: "{colors.on-accent}"
    typography: "{typography.text-xs-strong}"
    rounded: "{rounded.full}"
    height: 1.25rem
  meetup-row:
    backgroundColor: "{colors.card}"
    textColor: "{colors.ink}"
    typography: "{typography.display-sm}"
    rounded: "{rounded.md}"
  meetup-row-empty:
    backgroundColor: "{colors.ground}"
    textColor: "{colors.ink-2}"
    typography: "{typography.text-sm-strong}"
    rounded: "{rounded.md}"
  meetup-day:
    backgroundColor: "{colors.card}"
    textColor: "{colors.club-ink}"
    typography: "{typography.display-sm}"
  meetup-tonight:
    backgroundColor: "{colors.club}"
    textColor: "{colors.on-club}"
    typography: "{typography.display-sm}"
    rounded: "{rounded.xs}"
    height: 1.625rem
  button-primary:
    backgroundColor: "{colors.club}"
    textColor: "{colors.on-club}"
    typography: "{typography.text-sm-strong}"
    rounded: "{rounded.sm}"
    height: 2.25rem
  button-primary-hover:
    backgroundColor: "{colors.club-active}"
    textColor: "{colors.on-club}"
  button-secondary:
    backgroundColor: "{colors.ground}"
    textColor: "{colors.ink}"
    typography: "{typography.text-sm-strong}"
    rounded: "{rounded.sm}"
    height: 2.25rem
  button-danger:
    backgroundColor: "{colors.ground}"
    textColor: "{colors.danger}"
    typography: "{typography.text-sm-strong}"
    rounded: "{rounded.sm}"
    height: 2.25rem
  button-secondary-hover:
    backgroundColor: "{colors.card}"
    textColor: "{colors.ink}"
  message:
    backgroundColor: "{colors.ground}"
    textColor: "{colors.ink}"
    typography: "{typography.text-base}"
  message-hover:
    backgroundColor: "{colors.card}"
    textColor: "{colors.ink}"
    rounded: "{rounded.md}"
  message-meta:
    backgroundColor: "{colors.ground}"
    textColor: "{colors.ink-3}"
    typography: "{typography.display-xs}"
  message-secondary:
    backgroundColor: "{colors.ground}"
    textColor: "{colors.ink-2}"
    typography: "{typography.text-sm}"
  message-sending:
    backgroundColor: "{colors.ground}"
    textColor: "{colors.ink-3}"
    typography: "{typography.text-base}"
  message-failed:
    backgroundColor: "{colors.danger-tint}"
    textColor: "{colors.ink}"
    rounded: "{rounded.md}"
  message-failed-status:
    backgroundColor: "{colors.danger-tint}"
    textColor: "{colors.danger}"
    typography: "{typography.text-sm-strong}"
  avatar:
    rounded: "{rounded.md}"
    size: 2.5rem
  typing-dots:
    backgroundColor: "{colors.card}"
    textColor: "{colors.club-ink}"
    rounded: "{rounded.md}"
  mention:
    backgroundColor: "{colors.mention}"
    textColor: "{colors.ink}"
    rounded: "{rounded.xs}"
  channel-mention:
    backgroundColor: "{colors.ground}"
    textColor: "{colors.club-ink}"
  reaction:
    backgroundColor: "{colors.ground}"
    textColor: "{colors.ink}"
    typography: "{typography.text-xs-strong}"
    rounded: "{rounded.full}"
    height: 1.75rem
  reaction-mine:
    backgroundColor: "{colors.card}"
    textColor: "{colors.ink}"
    typography: "{typography.text-xs-strong}"
    rounded: "{rounded.full}"
    height: 1.75rem
  tag-new:
    backgroundColor: "{colors.accent}"
    textColor: "{colors.on-accent}"
    typography: "{typography.display-2xs}"
    rounded: "{rounded.xs}"
  tag-agent:
    textColor: "{colors.club-ink}"
    typography: "{typography.display-2xs}"
    rounded: "{rounded.xs}"
  new-line:
    backgroundColor: "{colors.accent}"
    height: 2px
  divider:
    backgroundColor: "{colors.rule}"
    height: 1px
  meter-track:
    backgroundColor: "{colors.rule-strong}"
    rounded: "{rounded.full}"
    height: 0.375rem
  composer:
    backgroundColor: "{colors.ground}"
    textColor: "{colors.ink}"
    typography: "{typography.text-base}"
    rounded: "{rounded.lg}"
  jump-latest:
    backgroundColor: "{colors.club}"
    textColor: "{colors.on-club}"
    typography: "{typography.text-sm-strong}"
    rounded: "{rounded.full}"
    height: 2.125rem
  jump-new:
    backgroundColor: "{colors.accent}"
    textColor: "{colors.on-accent}"
    typography: "{typography.text-sm-strong}"
    rounded: "{rounded.full}"
    height: 2.125rem
  presence-dot:
    backgroundColor: "{colors.presence}"
    rounded: "{rounded.full}"
    size: 0.625rem
  guest-banner:
    backgroundColor: "{colors.shell}"
    textColor: "{colors.shell-text}"
    typography: "{typography.text-sm}"
  sheet:
    backgroundColor: "{colors.ground}"
    textColor: "{colors.ink}"
    rounded: "{rounded.xl}"
---

## Overview

Usuals is a real-time messaging app for clubs of friends: a run club, a gaming crew, a book club, a film club. It should feel like the noticeboard in the clubhouse, the place you check to see what's on, who's coming and what you missed. Not an office you log into.

**Sociable, dependable, lively.** Faces, names and reactions are everywhere. The next meet-up is always where you left it, and times are always right. The liveliness comes from activity, not decoration, so the conversation stays calm enough to read for minutes at a time.

**One product, every club's colors.** Usuals has its own neutral brand, and each club brings its own two colors and crest into it. Product chrome (the club switcher, the guest banner) stays neutral. Everything inside a club takes the club's colors. Club color only ever means "this club".

**The fixture board is the signature.** The next meet-up sits at the top of every channel like a line on a club fixture board: day, date, time and the club's measure in tall condensed capitals, with the title, who's going and the RSVP alongside.

The tokens in the front matter above are the source of truth; `starter/tokens.css` and `starter/tailwind.css` implement them, including the club color formulas and dark mode.

## Colors

**Fixed colors** never change between clubs: `shell`, `shell-line`, `shell-text` and `shell-muted` for product chrome; `presence` for online and away; `danger` and `danger-tint` for failed sends and destructive actions. `ground`, the conversation background, is white for every club in light mode.

**Club colors.** A club sets two colors, `club` and `accent`. Every other club color is derived from them in OKLCH, with relative color syntax (Safari and iOS 18 or later). `primary` is an alias of `club` for tools that look for a primary color; in code, use `club`. The values in the front matter are Lockside Runners' (the Towpath pair), so **in code, use the custom properties in `starter/tokens.css` (`var(--card)`), never these hex values**: every club derives its own. `tokens.css` holds the formulas, using CSS relative color syntax:

| Token | Used for |
|-------|----------|
| `club-deep` | Search field and hover in the channel list |
| `club-active` | The current channel; primary button hover |
| `on-club-muted` | Read channels and secondary text on the club color |
| `card` | Hovered messages, the meet-up row, cards |
| `rule`, `rule-strong` | Dividers; card and secondary button borders |
| `rule-control` | Borders that identify a control, like the composer (3:1 or more) |
| `ink`, `ink-2`, `ink-3` | Primary text; receding text; times and metadata |
| `mention` | Background behind @mentions |
| `club-ink`, `on-club`, `on-accent` | Club color used as text, borders and focus rings; text on the club color; text on the accent (it stays dark in dark mode) |

**Outside a club** (the landing page, sign-in, settings), Usuals uses its own neutral brand. Set `data-club="neutral"` there: it derives every token from the shell (`club` `#121417`, `accent` `#E4E7EB`), so `ink`, `card`, the rules and `button-primary` come out neutral in light and dark mode. The `--club` and `--accent` on `:root` are Towpath's, as a fallback; always set `data-club` on a page or a club's container.

**Curated pairs.** Clubs choose from eight pairs, in `tokens.css` as `[data-club="towpath"]` and so on. Setting `data-club` on any element re-derives every club color inside it. For colors stored with a club (the sample data's `colors.club` and `colors.accent`), put `data-club` and inline `--club` and `--accent` on the same element: the derived colors are only recalculated on `:root` and `[data-club]`.

`accent` on `club` is 3.4:1 at worst, enough for graphics and focus rings (crests, the agent's mark) but never for text.

To make a new pair, start with `club` between 0.28 and 0.38 OKLCH lightness and `accent` at 0.65 or above. The range alone doesn't guarantee a pass, so check these, in light and dark mode:

- 4.5:1 or more: `ink-3` on `card`, `danger` on `danger-tint`, `on-accent` on `accent`, `on-club-muted` on `club` and on `club-deep`, `on-club` on `club-active`, `club-ink` on `ground` and on `card`
- 3:1 or more: `rule-control` on `ground`, `accent` on `club`

**Dark mode** is part of the Club Themes differentiator, not core. `tokens.css` includes a starting point that applies only when `<html>` has `data-theme="dark"`, so the app stays light until you opt in. In dark mode `ground`, `card`, the rules and the inks take dark, club-tinted values, `club-ink` lightens and `danger` lightens to `#FF8A7E`. Components using the tokens switch by themselves, so Tailwind's `dark:` variant (which follows `data-theme` too) is only for exceptions. `club` itself almost disappears on a dark `ground`, which is why borders, focus rings and graphics on `ground` or `card` use `club-ink`, and why anything filled with `club` there (the primary button, the pressed RSVP, send, the jump and tonight pills) gets a 1px `club-ink` border in dark mode.

## Typography

**Antonio** is the display face: tall and condensed, with the feel of a fixture board. **Albert Sans** is the text face: warm, open and easy to read at message size for minutes at a time. Both are free on Google Fonts: load Antonio at 600 and 700, and Albert Sans at 400 to 700. Loaded with a `<link>`, they match `tokens.css` as written; with `next/font`, point `--font-display` and `--font-text` in `tokens.css` at the variables it gives you.

- `display-2xs` and `display-xs` are labels: tags (AGENT, NEW), section labels (CHANNELS), message times and day separators. Set them in capitals.
- `display-sm` is the meet-up row: day, date, time, measure and going count, in capitals.
- `text-xs-strong` is the counts in unread badges and reaction pills.
- `display-md` is the club name; `display-lg` the channel name in the header, stepping down to 1.875rem on tablets and 1.5rem on phones. These keep their written case.
- `display-xl` and `display-2xl` are for the landing page only.
- `text-base` is messages, names (`text-base-strong`) and the composer. `text-sm` is topics and secondary text; `text-sm-strong` is buttons. `text-xs` is the typing indicator, "(edited)" and hints. `text-lg` is sheet titles on phones.

Neither face has tabular figures, so give anything whose figures change while you watch (the countdown, the going count, badge and reaction counts) a min-width, so the cells after it don't shift as it ticks. Never set message text in the display face. In Tailwind, every style is a `text-*` utility that carries its size, weight, line height and tracking; add `font-display` or `font-text`, and `uppercase` where the style calls for it (`font-display uppercase text-display-sm`).

## Layout

**The spacing scale and the tokens are the system; the layout is a default.** The columns, breakpoints and the meet-up row's wrap points below are one answer to the "moving between clubs and channels" design challenge. If your design goes another way, replace them here and keep the rest.

The conversation has 32px side padding on desktop, 24px on tablets and 16px on phones, and its messages stop widening at 55rem; the header, the meet-up row and the composer span the full column.

| Width | Layout |
|-------|--------|
| 1280px and up (`wide`) | Club switcher (4.75rem), channel list (17rem), conversation, and an open thread as a fourth column (25rem) |
| 1100 to 1279px (`desktop`) | Switcher, channel list and conversation; a thread overlays the conversation |
| 760 to 1099px (`tablet`) | Switcher and conversation; the channel list opens as an overlay |
| Below 760px | One screen at a time: your clubs and channels, the conversation, or a thread |

By default, the meet-up row is pinned above the conversation at every width. It's at least 3.25rem tall. It wraps by the header's width, not the viewport's (container queries): onto two lines at 820px and below, with the measure moving to the start of the title line at 420px and below ("8.2 km · Canal loop to Lock 17", in the text face), and onto three lines at 360px and below. Its type steps down at most twice (`display-sm` to 1rem, then 0.9375rem on phones) rather than shrinking to fit.

**Motion** uses one duration, 180ms, with ease-out, for hover, the switcher's current-club bar and panels. New messages may fade in. The typing dots, and the agent's caret while its reply streams in, are the only things that move on their own, because something really is happening. Respect `prefers-reduced-motion`.

## Elevation & Depth

The interface is flat and separated by tone: the shell, the club color and the white conversation. Shadows are only for things that float above the conversation: the message action bar (`--elevation-sm`), jump buttons (`-md`), the going list and an overlaying thread panel (`-lg`), and bottom sheets, cast upward (`-sheet`). `tokens.css` holds the values, which deepen in dark mode. The action bar gets a 1px `rule-strong` ring and the going list a 1px `rule` ring, so their edges hold on any background. Bottom sheets and the going list sit over a scrim of `shell` at 40% opacity on phones.

## Shapes

Rounded rectangles throughout. Avatars are rounded squares (`md`), never circles: circles are reserved for presence dots, unread badges, reaction pills, jump buttons and meters, so a status is never mistaken for a person.

## Components

**Club switcher.** A narrow `shell` column of crest tiles. Each tile is a line icon in the club's `accent` on its `club` color, with the club's next meet-up under it ("TONIGHT 19:00", "FRI 13 NOV", by the meet-up row's day rules below). The current club gets an `accent` ring and a white bar at the edge; clubs with unread messages get a white dot, or a filled badge if any of it is addressed to you: "@1" for mentions, and just the number once direct messages are among them. Above the clubs a tray on `shell-line` opens Activity, with the number of new rows on the same filled badge in the neutral colors. A last tile, a plus outlined in `shell-line`, joins or starts a club. On phones the switcher becomes a row along the top of the channel list.

**Channel list.** The crest, club name and member count at the top, then search, channels and direct messages (each with a 1.25rem avatar and presence). Your own row sits at the foot: avatar, name, status and the way into settings, all one link, with Sign out beside it. Mentions get their own badge ("@1"), a filled `badge`; the ordinary count beside it is outlined in `on-club-muted`, so a mention stands out by more than color. Private channels show a lock instead of `#`. The search fill is only a shade off `club`, so its icon and placeholder are what identify it. A plus beside the "Channels" heading makes a new one. The main channel comes first and the others from A to Z, so they never move. An "Unread" toggle above the list (`club-active`; `on-club` with a check when on) leaves only what has something new, and the open conversation. Below the list, "More channels" has the public ones you haven't joined, each with its member count and a `club-active` Join button. A private channel you aren't in never appears here, not even as a lock.

**Jump to.** The search field above the channels, a search icon in the channel header where the channels aren't in view, or Ctrl/Cmd+K, opens a dialog over everything: one field and a list of clubs, channels and people from all their clubs, each 2.75rem tall with its icon, its name in `text-base-strong`, the club in `text-xs` `ink-2` below and what is unread at the right. The chosen one is on `card`. Before typing it shows what is unread, then where they were last.

**Direct messages.** Below the channels, the latest on top, with a plus for a new one. They stay where they are while the pointer or the focus is among them. Every unread message counts as addressed to you, so the count is always the filled badge, without an "@"; a mention in there adds nothing. The conversation has the other person's avatar, name and state for a title, and no online line or member list. Once they leave the club they are "Former member" there for good, and a line on `ground` with a `rule` on top takes the composer's place. Pressing a name or an avatar (or Enter on a message) opens a card with a 4rem avatar, their role and a Message button.

**Search results.** Below the places in the same list, under "Messages in Lockside Runners" in `text-xs` `ink-2`: the newest 20, then "Show more messages". Each has the sender's `1.75rem` avatar, the name in `text-base-strong` with the time at the right in `text-xs` `ink-2`, the channel (or "Direct message with Fran", or ", in a thread") below it in the same style, and up to three lines of the message in `text-sm`, starting shortly before the first match. The words that match are bold and `club-ink` with nothing behind them: `mention` means "@person", so it never marks a match. The old results stay until the new ones are in, but can't be chosen. With no results it names the club that was searched and suggests fewer or shorter words. When there is too much to look for it says what the limits are, in `danger`, and searches nothing.

**An earlier message** (from a search or a link). It opens in the middle of the conversation between its neighbors, focused, on `card` with a 3px `club-ink` line at its left edge. The `jump-latest` pill stays for as long as they are there, and older and newer messages load at either end. A message that was deleted, that they may not see or that never was gives the same "This message isn’t available" and a link to the latest ones.

**Channel header.** On desktop and tablets: a `#` (or the lock) in `club-ink`, the channel name in `display-lg` `ink`, the topic in `text-sm` `ink-2` on one line, truncated, and the channel's actions at the right (search, members, pins). On tablets the topic drops, and a button that opens the channel list leads the header, with the club's unread count on it: a `club` pill at least 2.25rem tall. The list lies over the conversation, on a scrim of `shell` at 40%, and closes with Escape, a press beside it or a choice. On phones it becomes the `club` bar below.

**Buttons.** 0.875rem side padding; on phones, the main touch controls (send, back, the RSVP) are at least 2.75rem in both directions. Destructive actions use `button-danger` with a 1px `danger` border, never white on `danger`, which fails in dark mode.

**Focus.** A 2px `club-ink` outline, offset 2px. On the club color it's `accent`, and on the shell it's white. Keep the ring outside the element, so it sits on `club` rather than `club-active` (where `accent` can fall under 3:1); in a scrolling list, give the list enough padding that the ring isn't clipped. In forced colors (Windows' contrast themes), where shadows and fills go away, only what has the focus gets an outline, and what is current, pressed or chosen gets the system's own selected colors.

**The meet-up row.** A strip of cells separated by dotted `rule-strong` lines: day, date, time, measure, the title in `text-sm-strong`, up to three faces with the going count, then the RSVP. The RSVP is a `button-primary` toggle with a tick when you're going and a `button-secondary` when you're not. The place follows the title in `ink-2` on one-line rows (headers wider than 820px), and always appears in the going list and the meet-up sheet. The row's states change cells in place, so it never gets longer:

| State | When | Day and date cells | The rest of the row |
|-------|------|--------------------|---------------------|
| Upcoming | Two days or more away | The day and the date | Title, faces, going count, RSVP |
| Tomorrow | The day before | "Tomorrow" and the date | As upcoming |
| Tonight or today | On the day, and from two hours before the start even across midnight | The `meetup-tonight` pill ("Tonight" once it's 17:00 or later in the meet-up's time zone, "Today" before), then the countdown in place of the date ("IN 45 MIN" under two hours, "IN 3 HRS" from then) | As upcoming |
| Went | Once its start time has passed | Grayed to `ink-3` | "went" and a button to plan the next one |
| Canceled | Until someone plans the next one | The day, date and time struck through | "Canceled." and the reason in place of the title; no faces or RSVP; a button to plan the next one |
| None | No upcoming meet-up | `meetup-row-empty`: a 1.5px `rule-strong` outline | An invitation in `ink-2` and a button to plan one |

Someone whose own clock says something else reads their time after the meet-up's: "19:00 · 20:00 for you" in `text-xs` `ink-2`, or on a line below the title once the header is 420px or narrower. The title and the going count both open the meet-up's details. The RSVP says "I'm going" either way, with the tick once you are, and is as wide without it. An answer that didn't get through says so in `danger` below the row.

**The meet-up's details.** A dialog, or the sheet on phones: day and time, place, measure, who planned it, the RSVP at full width, and who is going with you first. Whoever may change it has Edit and "Cancel the meet-up" at the bottom. Canceling asks for a reason, which everyone sees.

**Planning a meet-up.** Title, date and start time side by side, place, the club's measure and the time zone, which starts as the planner's own. The measure's label and example follow the crest ("Distance", like "8.2 km"). What the database refuses is said above the buttons, and everything they filled in stays.

**The meet-up on phones.** The channel header becomes a `club` bar at least 3.5rem tall: a back button (with the number of unread messages waiting in the club), the channel name in `on-club` with a decorative `#` in `accent` (hidden from screen readers, so it isn't text), and the channel's actions: search and the details. A name that doesn't fit ends in "…". There is no bell, to leave the name its room: the notification choices are in the channel's details, and a muted channel has the small struck-through bell of the channel list after its name. A direct message has no details, so it keeps the bell. The meet-up row sits under it, full width with square corners: day, date and time on the first line with the RSVP (2.75rem tall) at the end, the title on the second, and the going count under the RSVP, wrapping at the widths in Layout. Selecting the row or the going count opens the meet-up sheet: the day and time in the display face at 1rem in `club-ink`, the title in `text-lg`, the place, measure and organizer in `ink-3`, a full-width 3rem RSVP, then everyone who's going.

**Message actions.** A small bar on `ground` with a 1px `rule-strong` ring and `elevation-sm` at the message's top right, half above it, on hover and while the keyboard is in the message: five quick reactions, the emoji picker, a reply button and a menu with the rest (copy, who reacted, edit, delete). Below 760px the quick reactions are left out, because the bar would cover the author's name. Buttons are 2rem, and one you already used is `card` with a `club-ink` ring. On a touch screen, hold the message for half a second to get the same in a sheet. The bar is one Tab stop between the message and its reactions, with the arrow keys inside. Escape on a message moves the focus to the conversation's field; in a thread it closes the thread.

**Reactions.** Pills below the text, 0.375rem apart, in the order the first of each came. Yours has a `club-ink` border on `card`, not just another tone. Pressing one adds or takes back yours. Emoji are set in the system's emoji font, because text fonts have some of them in black and white.

**The emoji picker.** A search field above a grid of 2.5rem cells in groups with `text-xs` `ink-2` titles. It opens with the focus in the search, except in a sheet, where that would bring up the phone's keyboard. Enter picks the first match.

**Editing and deleting.** Editing happens in place, in a field like the composer, with Save and Cancel below it. An edited message ends in a small `ink-2` "(edited)". A deleted one leaves "Message deleted" in italic `ink-2`, so it can't be mistaken for something a person wrote. Deleting asks first, because it can't be undone.

**Mentions.** People are a semibold `@name`; channels are a semibold `#name` (or the lock and name, for a private one). The `@`, `#` or lock and the weight are what set them apart from the text around them, not the color alone. Typing `@` or `#` opens up to five suggestions above the composer: a popover on `ground` with `lg` corners, `elevation-lg` and a `rule` ring, rows at least 2.75rem tall on phones, the chosen one on `card` and semibold.

**Messages.** A 2rem avatar on phones, 0.75rem from the text. Rows have 0.375rem by 0.75rem padding and bleed 0.75rem into the gutter, so the hover background lines up with the conversation's edge. Grouped messages drop the avatar and name, and show their time in the avatar's space on hover or focus. Reactions are pills with a `rule-strong` border; yours have a `club-ink` border. The typing indicator is a fixed line between the conversation and the composer, so it never moves the messages: the dots, then "Fran is typing…".

**Sending and failed messages.** "Sending…" goes after the text, where "(edited)" goes. A failed message keeps its text, with a status line underneath: an alert icon, "Not sent.", and "Try again" and "Delete" as underlined text buttons.

**New messages.** A line with a `tag-new` at its end marks where unread messages start. Jump buttons are pills: `jump-new` while unread messages are out of view, `jump-latest` otherwise. `jump-new` says how many ("3 new messages", up to "99+"). A channel opens at the line; with more than 200 unread it opens at the newest message, and a `jump-new` at the top leads up to the line.

**Composer.** A `rule-control` border that turns `club-ink` on focus, tool buttons in `ink-2`, and a solid `club` send button.

**Photos in the composer.** Up to four, in rows above the text: a 3rem thumbnail with `sm` corners, a field for the description on `card`, and a remove button. The rows scroll once they are taller than 11rem, so the conversation stays in view. What can't be added is said below the composer in `text-sm` `danger`. While files are dragged over the conversation, the composer's border is dashed `club-ink` and it says "Drop your photos to add them".

**The agent.** An agent's avatar is its mark in `club` on an `accent` tile, with an outlined, unfilled `tag-agent` ("AGENT") beside its name; on the club color (the DM list), the tag and its outline are `on-club-muted`. Its approval card has a `rule-strong` border, a `button-primary` naming the action and a `button-secondary` "Not now". Once decided, it folds into one `text-sm` `ink-2` line, with a tick in `club-ink` when it was approved or a cross in `ink-3` when it wasn't. At the monthly cap, the answer is replaced by a card with a `meter-track` filled in `club` and the count ("300 of 300").

**Guest banner.** On full-stack, a full-width strip above the app, with a white button for its call to action.

**Sheets (phones).** `ground` with `xl` corners at the top, `elevation-sheet` and the dialogs' scrim. A short grab handle in `rule-strong`, what it is about in `text-lg` with the message in `ink-2` below, and actions as full-width rows of 3rem. A press beside it, Escape and its last row close it.

**Presence.** Three shapes, so color is never the only difference: a filled dot on the corner of the avatar for online, a ring for away, and no mark for offline. The dot and ring are edged in the color behind them. On the club color and the shell they're `presence` (3:1 or more). On `ground` and `card`, `presence` is under 2:1, so draw the away ring in `ink-3` and don't rely on the dot alone: group people under "Online" (including away) and "Offline", or label the state. The lists of people label it, "Online", "Away" or "Offline", and so does the title of a direct message. On messages and in the list of direct messages the state, also offline, is part of the name for screen readers. Until it's known who is around, nobody gets a word or a mark.

**Icons.** Lucide, or Phosphor or Tabler at the same settings: round joins, a 1.75px stroke, 20px for actions and navigation, 18px in buttons, 16px inline. Crests use the same style at a heavier 2.25px stroke.

**Avatars and photos.** Generated avatars use DiceBear's Notionists style from each member's seed, on a pale tile (the `backgroundColor` list in `data/README.md`), so the line drawing holds on the club color and in dark mode. Photos keep their aspect ratio, up to 340px wide on desktop and full width on phones, with `md` corners and reserved space while they load. One photo is at most 24rem tall and never larger than it is. Two to four stand in rows of two, equally tall, 0.25rem apart. A panorama or a long screenshot stands whole on `card`, in a box no wider than 3:1 or narrower than 2:5. A GIF shows its first picture with a "GIF" label in `display-2xs` on the `shell`. While they upload, a `club-ink` bar on `rule-strong` stands below them with the percentage. A photo that can't be shown leaves its description in its place, and one line below all of them says why.

**The photo viewer.** The full screen on the `shell`, in light and dark mode: whose photo it is and when at the top, with "2 of 4" and the close button; the photo as large as fits; its description below. Previous and next are at the sides, and at the bottom of the photo on phones. The arrow keys do the same, and Escape closes it. The small version stands there until the large one has arrived.

**Links and their cards.** A link in a message is `club-ink` and underlined, and breaks anywhere rather than push the page wide. The first link may get a card below the text, at most 22rem wide: `ground` with a `rule-strong` border and `md` corners, the host in `text-xs` `ink-2`, always whole, with the site's own name beside it as far as it fits, the title in `text-base-strong` `club-ink` and the description in `text-sm` `ink-2`, each of those two at most two lines. The title is the link and covers the whole card, and the image is decoration. A wide image (400px or more, and 1.3 times as wide as high) stands above the text at 1.91:1, any other in a 5rem strip beside it. Its space is there from the start, in `card`, and stays when the image can't load. On hover the border turns `club-ink`. The card comes a moment after the message, and in search results a link is plain text.

**Logo.** The badge: a club badge with a speech-bubble tail and a U cut out of it, in `starter/logo/`. Use `usuals-mark.svg` above 24px. At 24px and below use `usuals-mark-small.svg`, a squarer bubble with a wider tail, which keeps it from reading as a security shield. Like all product chrome, the mark is one color and never a club's: `shell-text` on the shell, `ink` on light grounds. Both marks fill with `currentColor`, which an `<img>` can't set (it renders black), so inline them and set `color`. `favicon.svg` is the small mark for `<link rel="icon">` only, dark in a light browser and light in a dark one. At the top of the club switcher the mark stands alone, about 2.125rem tall. On phones the switcher is a row with no room for it, so it is left out. Beside the wordmark it's about 0.9 times the wordmark's font size, 0.3125rem away, with its tail on the baseline, and `aria-hidden="true"` so the name isn't read twice.

**Wordmark.** "usuals" in lowercase Antonio Bold, in `shell-text` on the shell.

**Thread summary.** One button below a message with replies, after its reactions: up to three `1.25rem` avatars with whoever wrote last first, "4 replies" in `text-sm-strong` `club-ink`, and "Last 18:25" (or the day) in `text-xs` `ink-2`. Unread replies add an outlined "2 new", and a filled "@1" when some mention you. It gets a `ground` background on hover, because the message behind it turns `card`.

**Thread.** The message at the top, a line with the number of replies, then the replies, drawn as in the channel. From `wide` it is a fourth column behind a `rule`. Below that it lies over the conversation at the right with `elevation-lg` and a 40% `shell` scrim, and the conversation can't be used until it is closed. On phones it is a screen of its own under a club-colored bar with a back button. Its own field, "Reply in this thread", is at the bottom, and typing shows only there. Opening it moves the focus to that field, or on a touch screen to the back or close button, so the keyboard doesn't cover the replies. Closing it gives the focus back to the message. Escape closes it too, unless something is written in the field. "Reply in thread" has a button on the action bar and is the first action in the sheet on phones; direct messages have neither.

**Unread replies.** Counted apart from the channel's messages: in the channel list a small threads icon with a number, after the channel's own badges. Inside the channel a row under the meet-up says "2 new replies in a thread" and opens the latest, because the message they hang from may be far up.

**Club members.** The member count under the club's name is a link-like button. It opens the same kind of list for the club. The owner and admins get a "Manage" button on the people they may manage, and that dialog holds the role and the removal. Leaving is at the bottom of the list, or for the owner, deleting the club, which asks for its name.

**Channel details.** A people icon and the member count in the channel header open a dialog with the topic, who is in the channel (you first, then a `text-xs` line with "Owner" or "Admin" and whether they're around), and what you can do: add people, edit, leave, delete. Each of those is a dialog of its own that comes back here. Whatever can't be undone says what is lost, and its button has a `danger` border and text, and a `danger-tint` hover. Below 760px it starts with the notification choices, which the header has no room for. A choice that is final, public or private, is two bordered cards with a radio button, and a line saying it can't be changed later.

**Picking one of several pictures** (a crest, a color pair, an avatar). Radio buttons that look like what they choose, 0.625rem apart, with a 2px `ink` border around the chosen one and its name beside the group's label. Avatars come twelve at a time at 3.5rem, under a 4.75rem preview of the choice, and "Show twelve more" replaces them.

**The landing page.** A wall of posters: two abreast from `tablet`, one below the other on phones, edge to edge, with square corners and no gaps. The first poster is `ground` and holds the headline (`display-2xl`, and `display-xl` below `desktop`), one sentence and the two ways in: "Try as guest" as a `button-primary`, "Sign up" as a `button-secondary`, both 3rem tall. Every other one is filled with one club's `club`, with its title in `display-xl` (`display-lg` below `desktop`) at `heading` line height and its text in `on-club-muted`. What is in the posters lines up with the header and the footer, which keep to the page's width. Each picture is a piece of the product on a sheet with `lg` corners at the top, cut off by the poster's lower edge as if it went on, under its channel's name with the `#` in `accent`. The pictures are built from the tokens, with the people of the guest clubs, and are hidden from screen readers: the text beside them says the same, and the first one has a sentence of its own. They have a day and a time but no date, because a date would soon be over. The poster about colors is `neutral` and shows every pair a club can choose. Only the typing dots move, three times and then no more, because nobody can stop them. On phones both buttons and the meet-up row of the first picture are on the first screen. Below the posters, "The clubhouse is open" offers the guest club once more, beside the mark at 17.5rem on desktop.

**Account forms** (sign-in, sign-up, a new password). One narrow neutral column (22.5rem) under the wordmark: the title in `display-lg`, an optional line in `ink-2`, fields, one `button-primary`, then links in `text-sm`. "Continue with Google" and the like come above the fields, each a `button-secondary` with the provider's mark in its own colors, and a `rule` with "or" sets it apart. What went wrong sits above the fields, on `danger-tint`, and takes the focus. When a form is done, the next step replaces it and its title takes the focus. While new accounts are closed, sign-up has no fields: the title says so, a `button-primary` leads to the guest clubs, and "Sign in" stays below.

**Opening the guest clubs.** Until they are there, an outline of the page in `card` at the sizes the real parts will have: header, meet-up row, messages, field, and from tablets up the columns. It keeps still, and a screen reader only hears "Opening the clubhouse…". When they don't load, a title, one line in `ink-2` and a `button-secondary` "Try again" take its place, and stay while it is tried again.

**Settings.** Beside the club switcher in the neutral colors, one column of at most 30rem: the profile with its own Save, then notifications, then the account (email, Sign out), each below a `rule`. Guests have only the notifications, behind a "Settings" link at the foot of the channel list.

**Activity.** A page like Settings, in the neutral colors: what was about you in all of your clubs, the newest first, 30 at a time with a "Show more" `button-secondary`. A row says "Fran mentioned you" or "Fran replied in one of your threads" beside a 2.25rem avatar, with the time at the right, the club and the channel in `text-xs` `ink-2` below it, and up to two lines of the message in `text-sm`. For a meet-up you're going to, a calendar in the club's colors takes the avatar's place, and the row has the new time and place, or why it was canceled. The first line is in `text-base-strong` until you have read it where it is: there is no "mark all as read", and looking at the list or at a single message changes nothing. A row opens its message among the others, or the meet-up's channel. Back returns to that row, with as many rows loaded as before. When there is nothing it says what would come here.

**Notification controls.** What of a channel may interrupt you is a bell in its header, before the people (below 760px its choices are in the channel's details instead): a plain bell for "Everything", an `@` for "Mentions only", a struck-through bell for "Muted". It opens a dialog with the three as radio buttons, each with a line on what still gets through, and a choice counts at once. A direct message has "Everything" and "Muted". Muting a club is a toggle beside Invite, `on-club` with the icon in `club` while it's on. While a club is muted, its channels show the struck-through bell and their own choice waits.

| Level | Channel's name | Beside it |
|---|---|---|
| Everything | Bold when unread | Every badge |
| Mentions only | Bold when unread | "@1", unread replies in your threads, a changed meet-up |
| Muted | Never bold, with a struck-through bell | "@1" and a changed meet-up |

The switcher, the back button on phones and the list button on tablets add up what the channels show, so they never say more than the list. A meet-up you're going to that has changed is a small calendar with a clock, and a canceled one a calendar with a cross.

**Quiet hours.** On the settings page: from, until and a time zone, with an offer on `card` to switch when the device is in another one. While they last there are no counts and no dots anywhere, only the calendar with a cross, and on Activity the number of canceled meet-ups. Names stay bold, so nothing gets lost, and the button over a conversation says "Jump to latest" on `club`, without a number. Others read "Anna is quiet until 08:00" with a moon, in their own time, above a direct message with you and on your card. They never see the schedule. Below that, the settings page lists every club, channel and conversation that isn't at "Everything", each with a Reset button.

**Not covered here.** Forms (creating a club), dialogs and confirmations, the connection bar ("Reconnecting…"), loading skeletons and an empty channel are yours to design. Keep them on the system: fields like the composer (a `rule-control` border that turns `club-ink` on focus), with a `text-sm-strong` label above and errors in `text-sm` `danger` below; dialogs and popovers on `ground` with `lg` corners, `elevation-lg` and a 1px `rule` ring, dialogs over a 40% `shell` scrim at every width; skeletons in `card`. When you design one of these, add it here.

## Do's and Don'ts

- Accessibility lives in `guidance/accessibility.md`, which stays out of your repo. Where it's missing (a cloud agent working from the repo), keep at least this: announce new messages through a separate, visually hidden polite live region, never by making the message list itself live.
