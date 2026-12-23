# GPT's review of Activity (2026-12-23)

Six findings, all fixed.

| #   | Finding                                                                              | Outcome                                                                 |
| --- | ------------------------------------------------------------------------------------ | ----------------------------------------------------------------------- |
| 1   | An answer from before they left a private channel could bring its notifications back | Fixed: it is thrown away, also when they are back by then               |
| 2   | When only the first page could be read again, deleted messages stayed on the others  | Fixed: the rest goes until it can be read                               |
| 3   | Every message in a busy channel loaded the whole list again                          | Fixed: at most every two seconds, and only when it can change something |
| 4   | Two canceled meet-ups in one channel counted as one                                  | Fixed: every row counts                                                 |
| 5   | Back from a result on page three led to the top of page one                          | Fixed: the pages and the row are remembered                             |
| 6   | "Show more" took the focus from wherever they had gone                               | Fixed: only while its button still has it                               |
