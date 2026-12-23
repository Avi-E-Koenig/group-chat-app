# GPT's review of search (2026-12-23)

Ten findings. Eight are fixed, two are left as they are.

| #   | Finding                                                                                  | Outcome                                                                                   |
| --- | ---------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------- |
| 1   | Someone removed from a channel kept the earlier messages they had open                   | Any refusal clears them                                                                   |
| 2   | A search on its way could bring back results from a channel they had just lost           | That channel stays out until their clubs have been read again                             |
| 3   | How long a search takes depends on messages in the whole index, also ones they can't see | Left: a small difference in time, and an index for each conversation would cost far more  |
| 4   | Building the index keeps everyone from writing until it is done                          | Left: a moment for the few hundred messages there are. A big table would need another way |
| 5   | Opening an old reply marked the channel beside it as read                                | It doesn't count as read                                                                  |
| 6   | Going back to another club with the dialog open left the first club's results            | The dialog starts again                                                                   |
| 7   | A guest who left a channel between two pages saw results twice                           | It goes on from a date, as the database does                                              |
| 8   | Words over the limits were left out without a word                                       | They are refused, and the dialog says why                                                 |
| 9   | Greek words with a sigma at the end weren't found by their start                         | Both forms count as the same, and a test compares the database with the page              |
| 10  | An old part of a thread was called "the latest replies"                                  | It says "Replies"                                                                         |
