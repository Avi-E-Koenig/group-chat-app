# Provisioning for the proving spike (2026-12-20)

What was created, how each piece was checked, and why storage changed from Backblaze B2 to Neon Object Storage. No secrets here: values live in a private env file outside the repo (`~/.config/usuals/.env`, mode 0600). Variable names will go in `.env.example` when the app is scaffolded.

Avi signed up for Neon, Ably and Backblaze in Claude's own browser session. Claude created the resources, saved the keys, checked each one with a live call, and closed the browser after each step (Avi: "open and close browser as you need info but don't keep it open when not used").

## Neon (database)

- **Constraint found:** Avi's Neon organization is managed by Vercel (his Vercel team is Pro), so the Neon console's "New project" button is disabled. Projects are created through Vercel → Storage → Neon.
- **Created:** `usuals-db`, Frankfurt (`aws-eu-central-1`), Free plan, Postgres 18. Vercel's managed Better Auth and Neon Realtime toggles left **off** (we run Better Auth ourselves; Neon Realtime isn't chosen).
- **Variables:** `DATABASE_URL` (pooled), `DATABASE_URL_UNPOOLED` (direct).
- **Check:** `select version(), current_user` over both URLs → PASS, Postgres 18.
- **Gotcha:** the URLs contain `&`, so the env file single-quotes every value; unquoted, `. .env` cut the URL and the client fell back to localhost.

## Ably (realtime)

- **Created:** app "Group chat demo" and a server key `usuals-server` with **revocable tokens on**. Revocation is what lets us cut a removed member's live access, and Ably only allows it on keys created with this setting. Capabilities: publish, subscribe, history, channel metadata, presence.
- **Variable:** `ABLY_API_KEY` (server only; browsers get short-lived tokens from our auth endpoint).
- **Check:** `GET /time` → 200; `POST /keys/{keyName}/requestToken` signed with the key → 201.

## Storage: why it changed

While creating the Neon project, Neon's setup pages showed **Object Storage**, which plan v3 and the [options doc](backend-options.md) didn't know about. Before choosing it over B2, Avi asked to check the two unknowns:

| Question                                   | How it was checked                                                                                                                 | Result                                                                                                                                                                                                |
| ------------------------------------------ | ---------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Does it work in a Vercel-managed Neon org? | Docs: no restriction mentioned, but no answer either. Live: `GET /api/v2/projects/{project}/branches/{branch}/storage` (read-only) | `200 {"enabled": true, "region": "eu-central-1", "force_path_style": true}`, and the console shows an "Object storage" tab on the branch                                                              |
| Is it beta?                                | Docs pages for storage and plans; the console storage page                                                                         | No beta or preview label anywhere. By contrast the plans page labels Realtime "free during the beta". Neon doesn't say "generally available" either. The **credentials API endpoint** is marked beta. |

Other facts from the docs that tipped it ([overview](https://neon.com/docs/storage/overview), [buckets](https://neon.com/docs/storage/buckets)):

- Files branch copy-on-write with the database: a PR's preview branch gets its own view of the files. This fits the per-PR Neon branches in the CI plan.
- Same S3 API as B2, so moving to B2 or R2 later is a config change, not a rewrite.
- One vendor fewer: no extra account, key or billing.
- Catch: Vercel's Neon integration does **not** sync the storage variables; they are added to each Vercel environment by hand.

**Avi decided: Neon Object Storage.** The Backblaze account is unused.

### What was created

- Bucket `usuals-media`, **private**, on the main branch.
- Credential `usuals-app-spike`, scopes `storage:read` + `storage:write`, no expiry. Replace with one expiring credential per environment before real users.
- Variables: `AWS_ACCESS_KEY_ID`, `AWS_SECRET_ACCESS_KEY`, `AWS_REGION`, `AWS_ENDPOINT_URL_S3`, `STORAGE_BUCKET`.
- **API gotcha:** creating a credential needs `"principal_type": "user"` in the body; the API reference's example curl omits it and returns 400.

### Check (AWS SDK v3, `forcePathStyle: true`)

| Step                                                          | Result                              |
| ------------------------------------------------------------- | ----------------------------------- |
| Presigned PUT, uploaded with plain `fetch` as a browser would | PASS 200                            |
| Presigned GET, 60 s expiry, content compared                  | PASS 200, content matches           |
| Unsigned GET of the same object                               | PASS 403 (bucket really is private) |
| List prefix                                                   | PASS                                |
| Delete the test object                                        | PASS                                |

Not yet checked: upload progress in a real browser, CORS from our origin, and link expiry. Those are part of the spike.
