# GPT review: signing in with GitHub (#30)

- **Date:** 2026-12-23 · **Reviewer:** GPT via Codex CLI, read-only, through the watchdog wrapper.
- **Question:** unconfirmed addresses, being taken for another GitHub user, and answers from GitHub that aren't what we expect.

No way into someone else's account with valid answers from GitHub. Fixed:

- **GitHub's answers were trusted without a look.** The number, the name and the addresses are checked now. Anything unexpected ends the sign-in with "didn't work, try again", and no longer blames the address.
- **More tests:** odd answers, GitHub being down, and an address that already has an account.

Not changed:

- **Someone who changes their address at GitHub keeps the old one here.** Whoever has the old mailbox next can choose a password, and that ends signing in with GitHub. The same as with Discord.
- **Better Auth logs GitHub's reason when a sign-in can't be completed.** It does so past our own logger. The reason is a code with a sentence from GitHub, without a name or address.
- **Longer name for `STAYS`.** Its comment says the same.
