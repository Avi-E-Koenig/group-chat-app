# GPT's review of who's around

GPT read the finished change of the fourth ticket of [stage 4](https://github.com/Avi-E-Koenig/group-chat-app/issues/62), read-only. Claude checked each finding against the code.

**Fixed**

| Finding                                                                                                                             | Now                                                              |
| ----------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------- |
| Going away while the connection was down, or a failed return to the club, left the others with the old state until the next change. | The state is sent again whenever Ably may not have it.           |
| Leaving a club just after opening it could enter it again, because asking who is there attaches the channel.                        | It doesn't ask once it has left.                                 |
| Switching away and back quickly could show an old answer after a newer one.                                                         | Only the latest answer counts.                                   |
| Guests never became away.                                                                                                           | They do, by the same five minutes.                               |
| New messages scroll the list, which counted as someone being there.                                                                 | Only the pointer, the keyboard and coming back to the tab count. |
| Screen readers heard "online" and "away" in direct messages and on messages, but not "offline".                                     | All three.                                                       |

**Tests added:** each of the first three with a stand-in for Ably, hearing another member come and change on the real one, and the typing line for one to four people.

**Left as it is**

- **No test shows that Ably sends nothing for the clubs that aren't on screen.** The tests show that the app hears nothing. The rest is Ably's documented behavior for a channel without `PRESENCE_SUBSCRIBE`.
- **The browser test of coming back online can pass during the grace period.** The message that has to arrive right after it is the proof of the connection.
