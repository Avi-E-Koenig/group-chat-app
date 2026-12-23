/**
 * Ably counts everyone who connects in a month, and our plan has 1,000. From here on nobody can sign up, so the rest is
 * for people who have an account.
 */
export const SIGN_UP_STOP = 900;
/** From here on, whoever hasn't connected yet this month has the app without live events. */
export const LIVE_STOP = 980;
