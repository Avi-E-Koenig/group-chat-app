# GPT's review of replying in threads (2026-12-23)

Six findings. Five fixed, one left as it is.

| #   | Finding                                                                                                | Outcome                                                                    |
| --- | ------------------------------------------------------------------------------------------------------ | -------------------------------------------------------------------------- |
| 1   | A reply confirmed before the thread's first answer could disappear until the next news                 | Fixed: the thread asks once more. Test added                               |
| 2   | A message confirmed after the channel was closed and opened again could be missing without a live hint | Fixed: the channel asks again. It was there before threads. Test added     |
| 3   | The field took replies before the thread had loaded, and a refusal then lost them                      | Fixed: what is written waits in the field until the thread is there        |
| 4   | A deleted message whose replies are all deleted too can't be opened from the channel                   | Left: nothing in it can be read. An open thread or its address still works |
| 5   | Tabs from before this release would show typing in a thread as typing in the channel                   | Fixed: it has an event name of its own                                     |
| 6   | The notification tests would have missed two rows for one person                                       | Fixed: they count the rows                                                 |

The browser tests found one more: in a narrow window with a mouse, the action bar covered the author's name. The new button made it worse. The quick reactions are left out there, and the emoji button still has them.
