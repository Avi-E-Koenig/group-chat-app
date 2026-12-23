# GPT review: signing in with Discord (#30)

- **Date:** 2026-12-23 · **Reviewer:** GPT via Codex CLI, read-only, through the watchdog wrapper.
- **Question:** ways for a former owner of an address to keep access, races and cookies on the way back from Discord, and what still reaches the log.

Discord's way in ends with a new password, also when someone is coming back from Discord at that moment. Fixed:

- **A leftover cookie.** In that race the browser still got the cookie of the session that had just been ended. It is told to drop it now, and the test looks at the headers.

Not changed:

- **Google stays connected after a new password.** GPT would disconnect it too, for a company account whose address was renamed and given to someone else. It is the account of the person at Google, and nothing could connect it again yet. The [Google review](2026-12-23-google-sign-in-gpt.md) has the same point.
- **A sign-in with the old password isn't checked again after five minutes.** No request can run that long here.
- **The race loses the invite.** It takes two requests within milliseconds, and the invite link still works.
- **The log names the path of a failed request.** That is what makes the line useful, and none of our paths holds an address.
