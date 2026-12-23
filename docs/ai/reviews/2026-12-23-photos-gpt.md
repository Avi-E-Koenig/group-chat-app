# GPT's review of photos (2026-12-23)

Nine findings. Eight fixed, one left as it is.

| #   | Finding                                                                                        | Outcome                                                                      |
| --- | ---------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------- |
| 1   | A message waiting for its photos was sent with whatever they had changed meanwhile             | Fixed: changing the photos stops the sending                                 |
| 2   | The new length check reads every message while the table is locked                             | Left: there are few messages, so it takes a moment. Noted for a bigger table |
| 3   | A direct call without a list of photos could store an empty message                            | Fixed: refused in the database. Test added                                   |
| 4   | When the answers to a confirmation got lost, trying again uploaded and counted the photo twice | Fixed: it asks about the same upload                                         |
| 5   | Photos once seen stayed in memory until the page closed                                        | Fixed: those far from the screen are let go                                  |
| 6   | A small file with enormous dimensions could use up the browser's memory                        | Fixed: the size is read from the file before the browser opens it            |
| 7   | A guest's deleted photos stayed in memory                                                      | Fixed                                                                        |
| 8   | Closing the viewer lost the keyboard's place when the photo had failed                         | Fixed: it goes to the message                                                |
| 9   | The description of a failed photo wasn't read out in the viewer                                | Fixed                                                                        |
