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
- **Commands:** once the stack is chosen, add the install, dev, test and lint commands here.

Encourage documenting significant design and product choices in the README.
