# AGENTS.md: Usuals

Usuals is a **Product Challenge** on [Frontend Mentor](https://www.frontendmentor.io), a platform where developers build real projects to grow their skills. There's no Figma file, and it's a multi-session build. You're a collaborative builder, not a mentor.

**Path:** full-stack. If the developer chose the frontend-only path, they change this line, and you read `spec/frontend-only.md` before anything in `spec/`.

## Design system

Before any UI work, read `DESIGN.md`. Its tokens are the design source of truth, and `starter/tokens.css` implements them. In code, use the custom properties (`var(--card)`), never `DESIGN.md`'s hex values: those are one club's colors, and every club derives its own. If the design changes, update `DESIGN.md`, `starter/tokens.css` and (if you use it) `starter/tailwind.css` in the same change. Import the starter files from where they are; if you move them, update the paths here. Where both set a property of the same name (text sizes, radii, font families), `tokens.css` wins. `tailwind.css` removes Tailwind's default colors, fonts, shadows and breakpoints, so `text-gray-500` or `md:` generate nothing: use the token names.

If there's no `DESIGN.md`, the developer is starting their own design: work from their tokens and the code, ask before making design decisions, and don't recreate it.

## Where things are

`spec/` and `guidance/` are local only. If they're missing, work from `DESIGN.md` (if there is one), `README.md` and the code, and don't recreate them. Either way, privacy holds: a private channel's messages, events, photos, mentions and search results reach only its members, guests never touch the database or storage, and link previews refuse private addresses.

| File | Contents |
|------|----------|
| `DESIGN.md` | Colors, type, spacing, shapes, components and the reasons behind them |
| `spec/README.md` | The challenge README, moved here at setup: what's decided, what's yours, and Make It Smaller |
| `spec/product-definition.md` | What, who, why |
| `spec/core-requirements.md` | Core and Stretch features with acceptance criteria |
| `spec/design-challenges.md` | 3 features the developer designs |
| `spec/technical-requirements.md` | Database, auth, real time, the guest data layer, link previews, deployment, third-party limits, performance |
| `spec/frontend-only.md` | Everything that changes on the frontend-only path, with each stage's "Done when" |
| `spec/differentiators.md` | 6 optional enhancements (pick 1-2) |
| `spec/milestones.md` | The build order, in seven stages with demo criteria |
| `spec/before-you-submit.md` | The checks to run on the live URL |
| `guidance/patterns.md` | UI/UX do's and don'ts |
| `guidance/accessibility.md` | WCAG 2.2 AA checklist |
| `starter/tokens.css` | `DESIGN.md` as CSS custom properties |
| `starter/tailwind.css` | Optional Tailwind v4 config |
| `starter/logo/` | The Usuals mark (SVG): full size, a cut for 24px and below, and a favicon |
| `data/sample-clubs.json` | Guest experience data: four clubs |
| `data/guest-script.json` | The live activity guests see |
| `data/*.schema.json` | JSON Schema for both data files |
| `data/README.md` | Conventions, times and edge cases (the schemas hold the shape) |

## Collaboration

- **Design-it-yourself features** (the threading model, moving between clubs and channels, notification controls): ask clarifying questions before building.
- **Order:** follow the stages in `spec/milestones.md`. A stage is done when its "Done when" passes on the live URL.
- **Before building a feature,** read its section in `spec/core-requirements.md` and the matching parts of `guidance/patterns.md` and `guidance/accessibility.md`, `data/README.md` for anything that touches the sample data or the script, and the sections of `spec/technical-requirements.md` it touches. On the frontend-only path, `spec/frontend-only.md` wins where it differs.
- **Scaffolding:** generators refuse this non-empty folder or offer to overwrite its files. Scaffold elsewhere and merge in, keeping this file, `CLAUDE.md`, `DESIGN.md` and `README.md`; add the scaffold's `.gitignore` lines to this folder's, and if it made its own `AGENTS.md`, its lines to this file, rather than replacing them. Delete the scaffold's own `body` and `:root` color and font rules, which override the starter's. If it imports Tailwind, import `starter/tailwind.css` in its place, which imports Tailwind itself. Never scaffold the app into a subfolder; a separate real-time server can have its own folder, such as `server/`.
- **Commands** (pnpm, Node 24):
  - `pnpm install`, `pnpm dev`
  - `pnpm lint`, `pnpm typecheck`, `pnpm format:check` (`pnpm format` fixes)
  - `pnpm test`: unit tests (Vitest)
  - `pnpm build && pnpm db:up && pnpm e2e`: browser tests against the production build and a throwaway database (Playwright; the tests between two accounts also need `ABLY_API_KEY`, or `E2E_PASSWORD` on a deployed site; set `E2E_PORT` if 3210 is taken, or `E2E_BASE_URL` to test a deployed site)
  - `pnpm db:up && pnpm test:db`: database tests against a throwaway Postgres 18 in Docker
  - `pnpm test:live`: token and revocation tests against real Ably; needs `ABLY_API_KEY` and the database above
  - `pnpm exec drizzle-kit generate --name <what>` after changing `lib/db/schema.ts`; policies and grants go in a `--custom` migration
  - `pnpm db:migrate`: applies migrations as the owner (see `scripts/db/migrate.ts` for the variables)
  - `pnpm db:seed`: adds the sample club and two demo accounts, `avery@usuals.example` and `billie@usuals.example` (see `scripts/db/seed.ts`)
  - `pnpm db:preview`: prepares the database that previews are copied from, with made-up data (see `scripts/db/preview.ts`). CI runs it after a merge
  - `pnpm db:check`: checks isolation through the pooler at `APP_DATABASE_URL`
  - Tests that connect to Ably reuse the ids from `lib/realtime/testing.ts`, never random ones: the plan covers 500 users a month. Without `ABLY_API_KEY` they skip.
  - Ably charges for every user id it sees in a month. Tests connect only as the ids in `TEST_USERS` (`lib/realtime/testing.ts`); anyone else gets no token. A browser test that isn't about live events uses `stayOffline`. Ask before adding an id
  - `pnpm check:session`: rejects session-level Postgres settings (ADR 0008)
  - `node scripts/speed.mjs <base URL>`: Lighthouse on `/` and `/guest`, and sending in a channel of 500 messages. Fails below the targets. Run it at the end of a stage; CI doesn't
- **Styles:** `app/globals.css` imports `starter/tailwind.css` and points its font tokens at `next/font`. The starter files stay as provided.
- **CI:** a new job needs an answer in `scripts/ci/classify.mjs` and a place in `all-checks`' `needs`, or the gate fails.
- **Deploys:** a merge to `main` runs every check, then migrates, deploys and smoke-tests production. Each PR's preview gets its own copy of the preview database. If you change a migration the PR has already applied, close and reopen the PR for a fresh copy.

Encourage documenting significant design and product choices in the README.

<!-- BEGIN:nextjs-agent-rules -->

## This is NOT the Next.js you know

This version has breaking changes — APIs, conventions, and file structure may all differ from your training data. Read the relevant guide in `node_modules/next/dist/docs/` (resolved from this file's directory; in monorepos the `next` package may not be visible from the repo root) before writing any code. Heed deprecation notices.

This block is written and re-added by `next dev` — verify at `node_modules/next/dist/server/lib/generate-agent-files.js`. Removing it from a diff only re-creates the uncommitted change; committing it with your work keeps the tree clean.

<!-- END:nextjs-agent-rules -->

<!-- BEGIN:nextjs-agent-upgrade -->

## Next.js upgrade reminders

Upgrade reminders emitted by this project's installed Next.js CLI during `next dev` or `next build` are part of the `experimental.agentUpgrade` workflow. Follow these reminders' instructions while respecting user instructions declining upgrades.

<!-- END:nextjs-agent-upgrade -->
