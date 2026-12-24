# 0009. Photos: Neon Object Storage, validated uploads, short-lived signed reads

- **Status:** accepted, 2026-12-20 (Avi: "I approve"). [Amended](#amended-2026-12-23) 2026-12-23.
- **Decided by:** Avi chose Neon Object Storage over Backblaze B2 ([provisioning](../plan/provisioning.md)). He accepted the rules below.
- **Drafted by:** Claude Code. **Reviewed by:** GPT ([ADR review](../ai/reviews/2026-12-20-adrs-gpt.md)).
- **Evidence:** the [spike](../spikes/2026-12-20-backend-proof.md), check 3.

## Context

Photos in a private channel are private content. The spec wants uploads with progress, and link-preview images copied to our storage ([ADR 0005](0005-preview-images-copied.md)). A signed read link can't be revoked once issued, and anyone holding it can download the file again until it expires. So its lifetime is the leak window after a removal.

## Decision

- **One private bucket per environment.** Keys never contain file names.
- **Upload intent:** the browser asks our server, which checks membership, type (JPEG, PNG, WebP, GIF), size (≤ 10 MB) and a per-user daily quota. It records an `uploads` row binding uploader, channel and a staging key `incoming/{uploadId}`, and returns a presigned PUT for that key. The signature covers the content length **and the content-type header** (`signableHeaders`); without that, the spike stored an HTML file through a JPEG link. The browser uploads directly, with `XMLHttpRequest` progress events.
- **Confirm:** the server rechecks membership, reads the staged object's first bytes and checks the real type (magic bytes). Then it **copies** the object to a server-only key `c/{channelId}/{uuid}` and deletes the staging object. Only the copy is ever referenced. Replaying the presigned PUT can then only overwrite the dead staging key, never a validated photo. (Server-side copy was checked on Neon storage.)
- **Read:** photos resolve through an authorized attachment row. The server signs a GET valid **60 seconds** after a membership check, with `Content-Type` forced to the stored type, `X-Content-Type-Options: nosniff`, and `Cache-Control: private, no-store`. The client asks again when the link expires.
- **Preview images** (ADR 0005) go through the same confirm step.
- **Branches:** previews use a **branch with synthetic data**, never one copied from production. Until 2026-12-24 each pull request had its own copy of it. Copy-on-write would otherwise hand production's private photos, and database rows, to every preview.

## Amended (2026-12-23)

Avi approved the first two with the stage 5 spec. They replace what the decision above says about confirming and reading.

- **The copy is checked, not the staged file.** The signed PUT works for five minutes, so between the check and the copy someone could upload another file to the staging key, and that one would be copied unchecked. Now the server copies first and checks the copy, which no browser can write to: its size, magic bytes and dimensions, and that it doesn't say where the photo was taken. A copy that fails is deleted.
- **No `nosniff`.** A signed S3 link can override only a fixed set of response headers, and that isn't one of them. The checked bytes and the forced image type do that job.
- **Found while building:** every attempt to confirm copies to new keys, noted in the database first. With the same keys for all, a copy from an attempt that was given up could still arrive after a later one was checked, and replace it.
- **Found while building:** the staged files are deleted twice, right after the confirmation and an hour after the upload was asked for, because the PUT could bring them back in between.
- **After GPT's review:** signing links costs nothing, so one person could have used up the month's traffic for everyone. Each person has 200 MB a day, for links and for checking their uploads, and an upload can be checked five times.
- **After GPT's review:** a JPEG, PNG or WebP with any XMP is refused, because a redrawn photo needs none and XMP can hide a place in many ways. Exif is read instead, as Safari writes some. A GIF can't be redrawn, so its XMP is searched for the names that say where.

## Consequences

- A removed member's already-issued link works for up to 60 seconds.
- CORS allows any origin (Neon's default). That's acceptable because every write needs our signature, and the staging-then-copy flow limits what a write can do.
- Staged uploads that never get confirmed are deleted by a scheduled sweep.
- The credentials API is marked beta. Each environment gets its own credential, rotated if leaked. The spike's non-expiring credential is replaced before real users.
- Free plan: 5 GB of storage per project. Egress shares the project's 5 GB a month with Postgres, and exceeding it suspends compute. The upload quota protects this budget; client-side resizing alone wouldn't, because a client can skip it.
