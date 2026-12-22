# GPT review: the reconcile reducer (#13)

- **Date:** 2026-12-22 · **Reviewer:** GPT via Codex CLI, read-only, through the watchdog wrapper (30 s).
- **Question:** can any order of events lose or duplicate a message, hide a gap, or fetch forever?
- **Outcome:** one real bug, confirmed and fixed. Line numbers refer to the version GPT read.

Accepted:

- **A slow confirmation of your own message could hide a gap.** The state now remembers where the loaded messages begin and ignores a confirmation from before that.
- **A wrong hint could mask a real one.** The highest seq heard _during_ a request is now tracked on its own, as GPT suggested.
- **The simulation was too kind.** Confirmations can now be late, reordered or lost, the server's snapshot can fall anywhere during a fetch, the expected history start is tracked separately, and the second property no longer adds a fresh message that could hide a stall.

Rejected:

- **Dropping the protection against wrong hints.** It costs one number, and without it a single bad hint means fetching forever.

## Review (verbatim)

### 1. Concrete bugs

- **Delayed send acknowledgement hides a gap.** Commit own #1 → commit #2–5 → initial fetch returns [3,4,5] → delayed `sent(1)` → messages [1,3,4,5], cursor=known=5, `nextFetch=null`. #2 stays missing even after resync. `channel.ts:61–68,81–85`.
- **A bogus hint masks a legitimate one.** Loaded through #3 → hint 99 → requested → snapshot at #3 → commit #4 → hint 4 → receive empty/latest=3 → known=cursor=3, no fetch. `channel.ts:55–56,88–93`. Outside ADR 0007's honest-publisher guarantee, but relevant to `channel.test.ts:83–85`.

### 2. Property tests are kinder than reality

- Own commits and acknowledgements are atomic. No delayed, reordered or lost acknowledgements. This conceals the first bug. `channel.property.test.ts:102–106`.
- Snapshots occur only at request start or completion. Generate intermediate snapshots too. `channel.property.test.ts:56–64`.
- The oracle derives its expected history boundary from the reducer's output. Arbitrarily dropping a contiguous prefix passes. Track the initial page boundary independently. `channel.property.test.ts:29–31,76–79`.
- The second property always injects a **new** commit and hint, potentially repairing an already-stalled state. Also test delivery of the existing final hint followed by silence. `channel.property.test.ts:131–139`.

### 3. Simplifications

- Ignore `sent` rows below the loaded history boundary, consistently with initial-page trimming.
- Under ADR 0007, use `known = max(known, latestSeq)` and a boolean in-flight flag. If bogus-hint recovery matters, track the maximum observed **during** the request separately. `channel.ts:21–22,86–93`.
- Keep Map + sort at this scale. Correct the cursor comment to describe the loaded window. `channel.ts:15,100–111`.

### 4. Open questions

1. Hidden gap yes. No duplicate or infinite successful-fetch sequence found under the stated contract.
2. Partially honest. Hint disorder is modeled well, acknowledgement timing and the oracle need work.
3. The request watermark is the main avoidable complexity.
