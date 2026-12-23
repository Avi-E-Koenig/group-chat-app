import { describe, expect, it } from "vitest";
import {
  lookAt,
  mayManage,
  type Meetup,
  momentOf,
  nextMeetup,
  parseMeetup,
  parseReason,
  refuseStart,
  wallTime,
} from "./meetup.ts";

const details = {
  title: "Canal loop",
  place: "Brindley Bridge",
  measure: "8.2 km",
  startsLocal: "2026-11-05T19:00",
  timeZone: "Europe/London",
};
const planned = (startsLocal = details.startsLocal, timeZone = details.timeZone): Meetup => ({
  ...{
    ...details,
    startsLocal,
    timeZone,
    id: "m",
    organizerId: "ann",
    goingIds: ["ann"],
    canceledReason: null,
    rev: 0,
  },
  startsAt: new Date(momentOf(startsLocal, timeZone)!).toISOString(),
});
const at = (iso: string) => Date.parse(iso);

describe("reading the form", () => {
  it("takes what the form sends, tidied up", () => {
    expect(parseMeetup({ ...details, title: "  Canal loop ", extra: 1 })).toEqual(details);
  });
  it.each([
    { title: " " },
    { title: "x".repeat(81) },
    { place: undefined },
    { measure: "x".repeat(21) },
    { startsLocal: "2026-02-30T19:00" },
    { startsLocal: "2026-11-05T24:30" },
    { startsLocal: "2026-11-05T19:00Z" },
    // Postgres would take these, and mean something else by them or crash a browser.
    ...["FOO+3", "Foo/Bar+3", "+03:00", "CET", "IST", "", "Europe/Nowhere"].map((timeZone) => ({ timeZone })),
  ])("refuses %j", (change) => {
    expect(parseMeetup({ ...details, ...change })).toBeNull();
  });
  it("needs a reason to cancel", () => {
    expect([parseReason(" Storm "), parseReason(" "), parseReason(undefined), parseReason("x".repeat(201))]).toEqual([
      "Storm",
      null,
      null,
      null,
    ]);
  });
});

describe("clocks", () => {
  it("knows the moment of a wall time, and back", () => {
    expect(momentOf("2026-07-01T19:00", "Europe/London")).toBe(at("2026-07-01T18:00:00Z"));
    expect(momentOf("2026-07-01T19:00", "Asia/Kathmandu")).toBe(at("2026-07-01T13:15:00Z"));
    expect(wallTime(at("2026-07-01T18:00:00Z"), "Europe/London")).toBe("2026-07-01T19:00");
    expect(wallTime(at("2026-07-01T00:00:00Z"), "UTC")).toBe("2026-07-01T00:00");
  });
  it("refuses a time that the clocks skip, and takes the second of one that happens twice", () => {
    expect(momentOf("2027-03-28T01:30", "Europe/London")).toBeNull();
    expect(momentOf("2027-03-28T02:00", "Europe/London")).toBe(at("2027-03-28T01:00:00Z"));
    expect(momentOf("2026-10-25T01:30", "Europe/London")).toBe(at("2026-10-25T01:30:00Z"));
    expect(refuseStart({ ...details, startsLocal: "2027-03-28T01:30" }, at("2026-12-23T12:00:00Z"))).toBe(
      "no-such-time",
    );
  });
});

describe("how it reads", () => {
  const look = (now: string, meetup = planned(), zone = "Europe/London") => lookAt(meetup, at(now), zone);

  it("counts down as the day comes closer", () => {
    expect(look("2026-11-02T12:00:00Z")).toMatchObject({ state: "ahead", day: "Thu", date: "5 Nov", time: "19:00" });
    expect(look("2026-11-03T23:59:00Z").day).toBe("Thu");
    expect(look("2026-11-04T00:00:00Z")).toMatchObject({ state: "ahead", day: "Tomorrow", countdown: null });
    expect(look("2026-11-05T00:00:00Z")).toMatchObject({ state: "today", day: "Today", countdown: "in 19 hrs" });
    expect(look("2026-11-05T16:59:59Z")).toMatchObject({ day: "Today", countdown: "in 2 hrs" });
    expect(look("2026-11-05T17:00:01Z")).toMatchObject({ day: "Tonight", countdown: "in 2 hrs" });
    expect(look("2026-11-05T17:01:00Z").countdown).toBe("in 119 min");
    expect(look("2026-11-05T18:59:59Z").countdown).toBe("in 1 min");
    expect(look("2026-11-05T19:00:00Z")).toMatchObject({ state: "went", day: "Thu", date: "5 Nov", countdown: null });
  });

  it("is on from two hours before, also across midnight", () => {
    const late = planned("2026-11-06T00:30");
    expect(look("2026-11-05T22:29:00Z", late).day).toBe("Tomorrow");
    expect(look("2026-11-05T22:30:00Z", late)).toMatchObject({ state: "today", day: "Tonight", countdown: "in 2 hrs" });
  });

  it("goes by the meet-up's zone for everyone, and adds their own time where it differs", () => {
    // Already Friday in Tokyo, and still Thursday for the meet-up.
    const tokyo = look("2026-11-05T17:30:00Z", planned(), "Asia/Tokyo");
    expect(tokyo).toMatchObject({ day: "Tonight", time: "19:00", ownTime: "Fri 04:00" });
    expect(look("2026-11-05T17:30:00Z", planned(), "Europe/Paris").ownTime).toBe("20:00");
    expect(look("2026-11-05T17:30:00Z", planned(), "Europe/Lisbon").ownTime).toBeNull();
  });

  it("stays canceled, before and after", () => {
    const canceled = { ...planned(), canceledReason: "Storm" };
    for (const now of ["2026-11-02T12:00:00Z", "2026-11-05T18:30:00Z", "2026-11-09T12:00:00Z"])
      expect(look(now, canceled)).toMatchObject({ state: "canceled", day: "Thu", date: "5 Nov", lookAgainAt: null });
  });

  it.each(["Europe/London", "Asia/Kathmandu", "America/St_Johns", "Pacific/Chatham"])(
    "never shows something old when it only looks again when told to, in %s",
    (zone) => {
      const meetup = planned("2026-11-05T19:07", zone);
      const end = at(meetup.startsAt) + 60_000;
      let { lookAgainAt, ...shown } = lookAt(meetup, end - 60 * 60 * 60 * 1000, "UTC");
      for (let now = end - 60 * 60 * 60 * 1000; now <= end; now += 20_000) {
        const { lookAgainAt: next, ...fresh } = lookAt(meetup, now, "UTC");
        if (lookAgainAt !== null && now >= lookAgainAt) [shown, lookAgainAt] = [fresh, next];
        expect(shown, new Date(now).toISOString()).toEqual(fresh);
      }
      expect(shown.state).toBe("went");
    },
  );

  it("still reads right in a browser that doesn't know the zone", () => {
    expect(look("2026-11-02T12:00:00Z", { ...planned(), timeZone: "Europe/New" })).toMatchObject({ time: "19:00" });
  });
});

it("is changed by the organizer, the owner and admins, or anyone once the organizer has left", () => {
  const may = (viewerId: string, role: "admin" | "member", memberIds = ["ann", "cat"]) =>
    mayManage({ role }, { memberIds }, planned(), viewerId);
  expect([may("ann", "member"), may("cat", "member"), may("cat", "admin"), may("cat", "member", ["cat"])]).toEqual([
    true,
    false,
    true,
    true,
  ]);
});

it("finds the club's first one that is still to come", () => {
  const channel = (id: string, meetup?: Meetup) => ({
    ...{ id, name: id, topic: "", isPrivate: false, isMain: false, createdBy: null, memberIds: [] },
    meetup,
  });
  const channels = [
    channel("a", { ...planned("2026-11-08T09:10"), id: "sunday" }),
    channel("b", { ...planned("2026-11-05T19:00"), id: "over" }),
    channel("c", { ...planned("2026-11-07T10:00"), id: "off", canceledReason: "Closed" }),
    channel("d", { ...planned("2026-11-07T12:00"), id: "saturday" }),
    channel("e"),
    { id: "f", isPrivate: true as const },
  ];
  expect(nextMeetup({ channels }, at("2026-11-06T12:00:00Z"))?.id).toBe("saturday");
  expect(nextMeetup({ channels }, at("2026-12-06T12:00:00Z"))).toBeUndefined();
});
