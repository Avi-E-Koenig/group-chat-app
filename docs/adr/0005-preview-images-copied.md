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
