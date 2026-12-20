# 0001. Build in the open: record AI involvement in the repo

- **Status:** accepted, 2026-12-20
- **Decided by:** Avi
- **Drafted by:** Claude Code

## Context

This is a portfolio project. Its code is written mostly by Claude Code, and its plans and PRs are reviewed by GPT. A reviewer or interviewer should be able to see what Avi decided and what the AI did, not guess.

Avi's request (voice-dictated, transcription lightly corrected):

> "I want the repo to reflect our thought process, my decision making. I want full transparency that I'm using you and I'm using GPT. The goal of this repo is not only to make a good quality product, but also to reflect how I use AI to achieve that goal."

## Decision

- The plan is the first PR, and it stays a living document with a revision list.
- Every GPT review is committed verbatim, with what was accepted, rejected or left for Avi ([`docs/ai/reviews/`](../ai/reviews/)).
- Avi's requests and decisions are logged with dates ([`docs/ai/log.md`](../ai/log.md)). Lasting decisions get ADRs naming the decider.
- Commits written by Claude keep the `Co-Authored-By` trailer. PR bodies record the GPT round and Avi's approval.
- The README gets a "How this was built" section pointing at all of the above.

## Consequences

- More docs to keep current. The cost is small because Claude writes the entries as part of each task.
- Raw transcripts are not committed: they are long and include local paths and tooling noise. The log summarises them and quotes Avi where his wording matters.
