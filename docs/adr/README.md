# Architecture decision records

One file per lasting decision. Each records **who decided** (Avi), who drafted or reviewed it (Claude, GPT), the options and the reason.

| #                                            | Decision                                                                   | Status             |
| -------------------------------------------- | -------------------------------------------------------------------------- | ------------------ |
| [0001](0001-build-in-the-open-with-ai.md)    | Build in the open: record AI involvement in the repo                       | Accepted           |
| [0002](0002-stack.md)                        | Stack: Next.js + Supabase + Vercel                                         | Superseded by 0006 |
| [0003](0003-message-ordering.md)             | Message ordering: per-channel seq + (createdAt, id)                        | Accepted           |
| [0004](0004-live-events-postgres-changes.md) | Live events: Postgres Changes for durable, Broadcast for ephemeral         | Superseded by 0007 |
| [0005](0005-preview-images-copied.md)        | Link-preview images copied to our storage                                  | Accepted           |
| [0006](0006-stack-neon-ably.md)              | Stack: Next.js on Vercel + Neon + Better Auth + Ably + Neon Object Storage | Accepted           |
| [0007](0007-live-events-ably.md)             | Live events: Ably as a hint channel, scoped tokens, revocation on removal  | Accepted           |
| [0008](0008-database-access-rls.md)          | Database access: RLS with a transaction-local user, non-owner role         | Accepted           |
| [0009](0009-photo-storage.md)                | Photos: Neon Object Storage, presigned uploads, short-lived signed reads   | Accepted           |
| [0010](0010-side-threads.md)                 | Threads: side threads, one channel sequence, participants-only unread      | Accepted           |
| [0011](0011-notifications.md)                | Notifications: three levels, an Activity list, quiet hours                 | Accepted           |
| [0012](0012-roles-and-access.md)             | Roles: the access part of Stretch #15                                      | Accepted           |
| [0013](0013-ui-stack.md)                     | UI: Tailwind v4 with unstyled Radix primitives                             | Accepted           |
| [0014](0014-live-user-limit.md)              | Two stops before Ably costs money                                          | Accepted           |
