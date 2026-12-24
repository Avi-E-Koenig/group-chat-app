# 0014. Two stops before Ably costs money

- **Status:** accepted, 2026-12-23.
- **Decided by:** Avi (opening sign-up, with a stop at about 900). **Drafted by:** Claude Code, which added the second stop.

## Decision

Ably counts everyone who connects in a calendar month (UTC), and our plan has 1,000 of them. The app keeps its own count and stops twice:

- **From 900 people**, nobody can make an account, by email or with Google, GitHub or Discord. The refusal is the one for closed sign-up.
- **From 980**, whoever hasn't connected yet this month gets no live token. The app works, but new messages only show up after coming back to the tab, and the line above the message field says so.

A token never outlives the month, so whoever is still there in the next one is counted again. December starts at 522, which is what Ably had counted before. Other months start at 6, for the fixed test users.

## Why

- **Our own count:** the app's Ably key can't read Ably's numbers, and those can lag behind. Every token goes through one function, so nobody can connect without being counted.
- **Two stops:** people who have an account may all come back in the same month, so refusing new accounts isn't enough by itself. The first number may be passed by a few who sign up at the same moment. The second can't be.

## Consequences

- The count says who was given a token, which can be a few more than Ably counts, never fewer. Someone who asked while Ably was down keeps their place.
- `live_users` holds who connected this month. Rows of earlier months are deleted.

## Amended (2026-12-24)

Avi moved Ably back to its free plan from 1 January 2027, and agreed to these numbers. They change by themselves with the month, in `lib/domain/live-limit.ts`:

| People in a month           | Until the end of 2026 | From 2027 |
| --------------------------- | --------------------- | --------- |
| Ably's plan                 | 1,000                 | 500       |
| The owner gets an email     | 700                   | 300       |
| Nobody can make an account  | 900                   | 400       |
| Newcomers get no live token | 980                   | 480       |

- **The email** is new. The job that runs every 30 minutes sends it at most once a month, and tries again after a failure. The address is a setting (`ALERT_EMAIL`), so it isn't in the repo.
- **Going over** the free plan costs nothing. Ably then lowers other limits for a while, such as how many can be connected at once. So the stops now protect the live updates of everyone who is already in.
