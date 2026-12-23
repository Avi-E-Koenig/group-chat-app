# GPT's review of reading threads

GPT read the finished change of the fifth ticket of [stage 4](https://github.com/Avi-E-Koenig/group-chat-app/issues/62), read-only. Claude checked each finding against the code.

**Fixed**

| Finding                                                                                                                                             | Now                                                 |
| --------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------- |
| A reply that arrived while access to a thread was coming back was ignored, and an older answer then left it out for good.                           | News during a request always waits for its answer.  |
| Reading only part of a thread left its count too high until something else happened.                                                                | The server is asked what is left, as for a channel. |
| After losing access, what was read out last stayed in the page for screen readers.                                                                  | It goes at once, in channels too.                   |
| When one thread's replies filled the whole first page and older messages failed to load, the channel said "This is the start" and offered no retry. | It says that it is loading, or offers to try again. |
| On tablets, messages behind an open thread counted as read.                                                                                         | Only once the thread is closed.                     |
| Turning a tablet or resizing the window could lose the focus.                                                                                       | It moves to the thread's visible close button.      |

**Tests added:** the first two, news during a request, other messages leaving the thread alone, and the focus across widths.

**Left as it is**

- **The migration locks `messages` while it builds its indexes.** True, but the table is tiny, so that takes milliseconds. Building them outside the transaction would give up that all waiting migrations succeed or fail together.
- **How far someone read in a thread is remembered after leaving the channel**, in that tab's memory only. Coming back starts at a later reply, so it can't hide anything.
- **A message without replies opens as an empty thread.** The next ticket needs that to write the first reply.
- **An open thread shows the latest 500 replies**, and says so. Without a limit, every new reply would load all of them again for everyone looking.
- **Catching up counts rows and not the channel's own messages.** Missing 500 replies takes ten small requests, and nothing goes missing.
