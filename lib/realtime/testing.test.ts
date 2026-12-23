import { expect, it, vi } from "vitest";
import { onlyTestUsers, TEST_USERS } from "./testing.ts";

it("never asks Ably for a token for anyone but the test users", async () => {
  const mint = vi.fn(async () => "token");
  const guarded = onlyTestUsers(mint);
  await expect(guarded({ clientId: "someone-new", capability: {}, ttl: 1 })).rejects.toThrow("TEST_USERS");
  expect(mint).not.toHaveBeenCalled();
  expect(await guarded({ clientId: TEST_USERS[0], capability: {}, ttl: 1 })).toBe("token");
});
