# GPT's review of photo storage (2026-12-23)

Eight findings, all fixed.

| #   | Finding                                                                                            | Outcome                                                                                                                                  |
| --- | -------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------- |
| 1   | Confirming an upload that never arrived, again and again, used up everyone's traffic for the month | An upload can be tried five times, and each person has 200 MB a day                                                                      |
| 2   | Asking for links had no limit per person, so one member could pause photos for all                 | The same 200 MB a day                                                                                                                    |
| 3   | A second attempt reserved room for more copies without checking that there is any                  | It checks first                                                                                                                          |
| 4   | A location could hide in photo data that was only partly read                                      | Photos may not carry XMP at all, and every part of the Exif data is read. In GIFs, a place that someone typed into a title isn't noticed |
| 5   | A search in a PNG left its own part of the file                                                    | It stays inside. It wasn't as slow as GPT feared, and a test limits the time                                                             |
| 6   | A photo deleted while its link was made could cause an error                                       | Everything is read once                                                                                                                  |
| 7   | A GIF without a picture was accepted                                                               | Its parts are checked                                                                                                                    |
| 8   | Requests that were refused still started a clean-up                                                | Only those that were let in do                                                                                                           |

Known limit: about 15 people who each use their whole day can still pause photos until the next month.
