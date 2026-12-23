# GPT's review of link previews (2026-12-23)

Ten findings, all fixed.

| #   | Finding                                                                             | Outcome                                                                                             |
| --- | ----------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------- |
| 1   | An edit through the version before could leave the old card on a new link           | Fixed: the database drops the card on any edit that doesn't keep it                                 |
| 2   | A failed query printed the message, with its links, in the log                      | Fixed: only the message's id and a code                                                             |
| 3   | Sending again with the same id but another text fetched a page nobody had linked to | Fixed: the link comes from the stored message                                                       |
| 4   | What a card cost told whether someone had shared the link before                    | Fixed: the same amount is set aside every time                                                      |
| 5   | Someone without allowance left could store a link without its image for everyone    | Fixed: such a fetch is kept apart                                                                   |
| 6   | Preview images could still say where they were taken                                | Fixed: refused, as for photos                                                                       |
| 7   | A page could call itself by another site's name                                     | Fixed: the real host always shows                                                                   |
| 8   | `https://trusted.example@other.example/` looked like the wrong site                 | Fixed: such addresses stay plain text                                                               |
| 9   | A preview was lost when the server stopped halfway                                  | Fixed: the clean-up every half hour tries it once more. A stop before the first query isn't covered |
| 10  | An edit deleted the old image only at the next clean-up                             | Fixed: right after the edit                                                                         |

The second finding held for the whole app: a failed query printed what people had typed. It is fixed where all queries pass, in `lib/db/private-errors.ts`.
