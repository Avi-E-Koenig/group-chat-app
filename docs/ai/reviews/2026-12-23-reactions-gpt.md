# GPT review: reactions and message actions (#62, first ticket)

- **Date:** 2026-12-23 · **Reviewer:** GPT via Codex CLI, read-only, through the watchdog wrapper.
- **Question:** who can read or write reactions, locks, races between quick presses, holding on a touch screen, focus, screen readers and scrolling.

No way found to read or write a reaction without access to the message. Fixed:

- **Leaving the channel and coming back** while a reaction was on its way could show the wrong state. The last press now wins across visits.
- **A failed first press took the second one with it.** The last press is sent all the same.
- **Two people after the last of the 20 places** were both told it worked. Whoever lost now gets a message.
- **Holding the field while editing** lost the phone's own menu, which pasting needs.
- **An open sheet stayed** when someone else deleted the message.
- **Screen readers on phones** had no sure way to the actions, because the bar needs hover or focus. Every message has a hidden button for them now.
- **Back in the sheet's picker** lost the focus.
- **Two weak tests:** one could pass without testing the scroll position, one relied on the order of rows. A new test lets a reaction and a removal happen at the same time.

Not changed:

- **Every reaction takes the conversation's lock.** Sending does too, and it is what keeps a reaction from overtaking a removal or deletion.
- **ArrowDown could reach a search result that is about to change.** That takes a key press within the same few milliseconds.
- **Every scroll reads the list of messages.** Only a few of them are measured.
