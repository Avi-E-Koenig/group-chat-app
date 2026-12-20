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
