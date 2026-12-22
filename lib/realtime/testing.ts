/**
 * Ably counts every user id it sees in a month, and the plan covers 500. So all test runs, here and in CI, share a few
 * ids instead of making new ones. Two runs at once can cut each other off, by revoking the same user's tokens. Set
 * TEST_SLOT for a set of ids of its own, only when that can't be avoided.
 */
export const testUser = (name: string | number): string => `test${process.env.TEST_SLOT ?? ""}-${name}`;
