# GPT review: signing in with Google (#30)

- **Date:** 2026-12-23 · **Reviewer:** GPT via Codex CLI, read-only, through the watchdog wrapper.
- **Question:** account takeover, ways around the request check, races with choosing a password, and what logs and errors reveal.

No way found around the request check, or to get into someone's account without their Google account or mailbox. Fixed:

- **An address that has changed hands.** Google goes on calling an outside address (an old company's, say) confirmed after it has passed to someone else. Its former owner could have made an account that stayed open to them after the new owner chose a password. Now only addresses Google runs itself are taken: Gmail, and Workspace through the `hd` claim.
- **One Google account is one person**, by a unique index. Two sign-ins at the same moment could have made two.
- **Database errors in the log** came with their values, which can be an address or a name. Only the error's code is logged now.
- **A message was wrong** for an account that has no password.
- **More tests:** simultaneous sign-ins, other spellings of the path, and the log.

Not changed:

- **Choosing a password doesn't disconnect Google.** GPT wanted that for the first finding. It would lock honest people out of the button, because nothing can connect it again yet, and the cause is gone.
- **An account keeps its address when the one at Google changes.** If a company hands that mailbox to someone else, they can ask for a new password. The same is true of every account with a password.
- **Signing up by email and with Google at the same moment** can end in a general error for one of the two. There is still only one account.
