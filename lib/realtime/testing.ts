import type { Mint } from "./server/token.ts";

/**
 * Everyone our tests may connect to Ably as. Ably counts each id once a month and charges for it, so every run, here
 * and in CI, shares these and nothing else gets a token. Two runs at once can cut each other off, because a
 * revocation reaches everyone with the same id: run one at a time. Think twice before adding one. A test that isn't
 * about live events uses `stayOffline`, and what a token allows is tested without Ably (`outbox.db.test.ts`).
 */
export const TEST_USERS = [
  // The demo accounts of the browser tests. Two talk to each other. The third signs out, which would cut them off.
  "test-1",
  "test-2",
  "test-3",
  // Changes its password in the browser tests, which signs it out everywhere.
  "test-live",
  // The live tests. CI runs them beside the browser tests, so they can't share those accounts.
  "test-ann",
  "test-ben",
] as const;

export type TestUser = (typeof TEST_USERS)[number];

/** Asks for a token only for the ids above. Any other is refused before Ably hears of it. */
export const onlyTestUsers =
  <Token>(mint: Mint<Token>): Mint<Token> =>
  async (params) => {
    if (!(TEST_USERS as readonly string[]).includes(params.clientId))
      throw new Error(`${params.clientId} isn't in TEST_USERS, and Ably would count it as a new user`);
    return mint(params);
  };
