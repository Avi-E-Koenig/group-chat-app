import { expect, it } from "vitest";
import { limitsAt } from "./live-limit.ts";

it("changes with the plan, when Ably's month does", () => {
  expect(limitsAt(new Date("2026-12-31T23:59:59.999Z"))).toEqual({ warn: 700, signUps: 900, live: 980 });
  expect(limitsAt(new Date("2027-01-01T00:00:00.000Z"))).toEqual({ warn: 300, signUps: 400, live: 480 });
  expect(limitsAt(new Date("2028-06-15T12:00:00.000Z"))).toEqual(limitsAt(new Date("2027-01-01T00:00:00.000Z")));
});
