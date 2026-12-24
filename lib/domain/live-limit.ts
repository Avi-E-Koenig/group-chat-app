/** All are numbers of people in one month, as Ably counts them. */
export type LiveLimits = {
  /** The owner gets an email, once a month. */
  warn: number;
  /** Nobody can sign up any more, so the rest is for people who have an account. */
  signUps: number;
  /** Whoever hasn't connected yet this month has the app without live events. */
  live: number;
};

/** Our Ably plan has 1,000 people until the end of 2026, and 500 from then on. */
const PRO: LiveLimits = { warn: 700, signUps: 900, live: 980 };
const FREE: LiveLimits = { warn: 300, signUps: 400, live: 480 };
const FREE_FROM = Date.UTC(2027, 0, 1);

export const limitsAt = (when: Date): LiveLimits => (when.getTime() < FREE_FROM ? PRO : FREE);
