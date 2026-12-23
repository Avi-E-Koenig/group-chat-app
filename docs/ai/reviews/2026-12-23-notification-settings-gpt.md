# GPT's review of levels and quiet hours (2026-12-23)

Seven findings, all fixed.

| #   | Finding                                                                                    | Outcome                                                                        |
| --- | ------------------------------------------------------------------------------------------ | ------------------------------------------------------------------------------ |
| 1   | When someone's quiet hours ended on an open page, its clock ran without a pause            | It stops at the end                                                            |
| 2   | An open conversation missed the other person's quiet hours starting or changing            | It asks once a minute while it is on screen, and only the newest answer counts |
| 3   | In quiet hours, "Jump to latest" still showed a number                                     | No number until they end. The place where they stopped reading stays           |
| 4   | Switching to this device's time zone threw away times that weren't saved                   | It saves the times on screen with it                                           |
| 5   | A level that couldn't be saved went back without a word when the dialog was already closed | A message below the bell says so, with "Try again"                             |
| 6   | Some buttons took the focus with them when they went                                       | It moves to the save button                                                    |
| 7   | Resetting a channel in a muted club said that it counts again                              | It says that the club is still muted                                           |
