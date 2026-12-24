# How AI is used in this repo

This project is built by one developer (Avi) working with two AI models. The repo is meant to show the product **and** the process, so the AI's part is recorded, not hidden.

## Roles

| Who                             | Role                  | Does                                                                                                                     | Doesn't                                                                 |
| ------------------------------- | --------------------- | ------------------------------------------------------------------------------------------------------------------------ | ----------------------------------------------------------------------- |
| **Avi**                         | Owner, decision-maker | Sets goals and scope. Makes every architecture, product and data decision. Approves plans and merges.                    | Rubber-stamp: he can overrule either model, and the reason is recorded. |
| **Claude Code** (Anthropic)     | Author                | Drafts plans, specs and tickets. Writes code, tests and docs. Runs checks. Folds in review findings after checking them. | Merge or make product decisions on its own.                             |
| **GPT** (OpenAI, via Codex CLI) | Critic                | Red-teams plans and reviews PRs, read-only.                                                                              | Edit files.                                                             |

## The loop

1. **Avi states a goal.** His words are quoted in the [log](log.md).
2. **Claude drafts** (plan, spec, ticket or code).
3. **GPT attacks the draft.** The brief, GPT's answer and what was accepted or rejected go in [`reviews/`](reviews/).
4. **Claude verifies GPT's claims** against code, docs or a live test before accepting them, then revises.
5. **Claude may merge stage 1 PRs** (Avi, 2026-12-22) once CI is green, plus a GPT review for auth, RLS, realtime and storage. Avi checks the live demo at the end of the stage. For anything else, Avi merges.
6. **Avi decides.** Lasting decisions become ADRs in [`docs/adr/`](../adr/), with who decided and why.

## Where to look

- [`log.md`](log.md): a dated log of requests, decisions and what each party did.
- [`reviews/`](reviews/): every GPT review, verbatim, with what was done about it. Square brackets mark a few words about personal goals that were changed on 2026-12-24, before the repo went public.
- [`../adr/`](../adr/): architecture decision records.
- [`../plan/`](../plan/): the living plan. Its revision list links to the reviews that changed it.
- **Commits** carry a `Co-Authored-By: Claude` trailer when Claude wrote them. PR descriptions say who reviewed (GPT round, Avi's approval).
