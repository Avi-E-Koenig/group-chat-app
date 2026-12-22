import { expect, it } from "vitest";
import { inviteFrom, withInvite } from "./rules.ts";

const invite = `/join/${"0f".repeat(16)}`;

it("only follows an invite on this site", () => {
  expect(inviteFrom(invite)).toBe(invite);
  for (const next of [
    undefined,
    null,
    "",
    "/app",
    "https://evil.example",
    `https://evil.example${invite}`,
    `/${invite}`,
    `${invite}/../..`,
    `${invite}\n`,
    "/join/short",
  ]) {
    expect(inviteFrom(next), String(next)).toBeNull();
  }
});

it("adds the invite to an address", () => {
  const next = `next=${encodeURIComponent(invite)}`;
  expect(withInvite("/sign-in", null)).toBe("/sign-in");
  expect(withInvite("/sign-in", invite)).toBe(`/sign-in?${next}`);
  expect(withInvite("/choose-password?token=a", invite)).toBe(`/choose-password?token=a&${next}`);
});
