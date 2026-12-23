# 0005. Link-preview images are copied to our storage

- **Status:** accepted, 2026-12-20
- **Decided by:** Avi (chose the recommended option). **Drafted by:** Claude Code. **Reviewed by:** GPT (round 2, agreed).

## Context

A preview's `og:image` lives on someone else's server. Loading it from there tells that site which of our members viewed the message, and when.

## Decision

The server fetches the image once, with the same SSRF checks as the page (pinned DNS, redirect re-checks, deadline). It caps the image at 1 MB, validates it as an image, and stores it in our bucket with bounded retention. Members load it from us.

## Consequences

- We host copies of third-party images, so the size cap and retention limit apply.
- One more outbound fetch per preview, covered by the per-account preview limit.

## How the fetcher keeps to public addresses (2026-12-23)

`lib/previews` sends every request, for the page, its image and each redirect, through one function.

- **Node's own client, not undici.** Pinning the checked address takes one `lookup` option. Node's client never follows a redirect and has no shared pool or dispatcher, and it is one dependency less.
- **DNS is asked directly**, not through the system. The system would add its own names and search domains, and slow answers would hold threads that the whole server shares.
- **The address check can't be replaced**, not even by a test. Tests bring their own DNS and connector, and turn a public address into this machine's only after the check. Lint keeps the app to `lib/previews/index.ts`, which has the real ones built in.
- **The page is read up to its body.** What people wrote on it can't choose the card, and most pages need far less than 1 MB. The number of tags is limited too, because deep nesting makes the parser slow.
- **Left open:** a public address that forwards to something private is that server's hole, and we can't see it.

## What is stored, and for whom (2026-12-23)

An address may hold a secret, so nobody may learn that someone else has shared a link before.

- **The cache is out of reach.** The app's database role can't read `link_previews`. It has a hash of the address, never the address.
- **Every message has a card of its own**, with its own random id and its own copy of the image. With a shared file, its id or date would tell that the link was known. It costs storage, and the 4 GB limit counts both.
- **A known link behaves like a new one.** Before anyone looks whether it is known, it counts against the hourly limit and 2 MB of the daily upload limit are held. What the image didn't need goes back once the card is made. The card, or its absence, waits as long as the first fetch took.
- **Someone without allowance gets cards without images.** What they fetch is kept apart, and only for others without allowance.
- **An image that may say where it was taken is refused**, as for photos. That includes any with XMP data in it.
- **Unfinished work is tried once more**, by the sweep that runs every 30 minutes. It covers a hint that got lost, but not a server that stops before the first query.
- **Left open:** the cache shows a page as it was up to 30 days ago. Someone who controls the page, or sees its visitors, can tell that it wasn't fetched again.
- **Images go after 90 days**, and the card stays without one. A deleted message, or an edit that changes the first link, deletes the card at once and the file right after.
