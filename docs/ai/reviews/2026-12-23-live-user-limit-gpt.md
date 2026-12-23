# GPT's review of the stop before Ably costs money (2026-12-23)

Seven findings. Six fixed, one left as it is.

| #   | Finding                                                                                     | Outcome                                                                              |
| --- | ------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------ |
| 1   | A token made before midnight on the last day works next month without being counted         | Fixed: no token outlives the month. Test added                                       |
| 2   | Newcomers waited for each other's request to Ably, and a token could outlive its session    | Fixed: counting is a short transaction of its own, before the session's time is read |
| 3   | The check for a new account from a provider needed a second connection inside a transaction | Fixed: it is asked before the callback starts                                        |
| 4   | Two people can sign up at the same moment as the 900th connects                             | Left: 900 is a soft limit with 80 places above it. The one at 980 can't be passed    |
| 5   | Two tabs of one person at the last place: the second was refused                            | Fixed: it looks again once it is its turn. Test added                                |
| 6   | After a refusal, notices on the person's own channel stayed away until a reload             | Fixed: the connection keeps trying and everything comes back by itself. Test added   |
| 7   | A refused page asked for a token several times                                              | Fixed: an answer counts for ten minutes. Test added                                  |

A second look at the fixes found three more. One fixed, two left as they are.

| #   | Finding                                                                                            | Outcome                                                              |
| --- | -------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------- |
| 8   | Ably can answer so late that the token still outlasts the session or the month                     | Fixed: such a token is thrown away. Test added                       |
| 9   | While Ably is down, people take a place without getting a token                                    | Left: they have an account, and most would take it that month anyway |
| 10  | A refusal just before midnight on the last day still counts for the first minutes of the new month | Left: at most ten minutes, once a month                              |
