# GPT's review of the link fetcher (2026-12-23)

It found no way to reach a private address. Two of its three findings are fixed.

| #   | Finding                                                                          | Outcome                                                                                                           |
| --- | -------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------- |
| 1   | When only one of the two DNS lookups fails, the other's answer is used           | Left: we only connect to addresses that were checked, and sites with broken IPv6 records would lose their preview |
| 2   | On a page that leaves out its body tag, text from the page could choose the card | Fixed: reading stops at the end of the head                                                                       |
| 3   | The test that nothing is looked up for a private address didn't watch the lookup | Fixed                                                                                                             |
