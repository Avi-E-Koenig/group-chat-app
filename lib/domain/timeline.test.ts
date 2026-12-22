import { describe, expect, it } from "vitest";
import { dayLabel, placeMessages } from "./timeline.ts";

const at = (authorId: string, createdAt: string) => ({ authorId, createdAt });

describe("placeMessages", () => {
  it("groups the same person within five minutes, but not across people or days", () => {
    const placed = placeMessages([
      at("ann", "2026-11-04T23:58:00"),
      at("ann", "2026-11-05T00:01:00"),
      at("ann", "2026-11-05T00:03:00"),
      at("ben", "2026-11-05T00:04:00"),
      at("ben", "2026-11-05T00:09:00"),
    ]);
    expect(placed.map(({ startsDay }) => startsDay)).toEqual([true, true, false, false, false]);
    expect(placed.map(({ grouped }) => grouped)).toEqual([false, false, true, false, false]);
  });
});

describe("dayLabel", () => {
  const now = new Date("2026-11-05T10:00:00");
  it.each([
    ["2026-11-05T00:01:00", "Today · Thu 5 Nov"],
    ["2026-11-04T23:59:00", "Yesterday · Wed 4 Nov"],
    ["2026-11-03T12:00:00", "Tue 3 Nov"],
  ])("%s is %s", (iso, label) => expect(dayLabel(iso, now)).toBe(label));
});
