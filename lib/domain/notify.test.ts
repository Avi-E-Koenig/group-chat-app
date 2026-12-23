import * as fc from "fast-check";
import { describe, expect, it } from "vitest";
import { wallTime } from "./meetup.ts";
import { lookAtQuiet, parseLevel, parseQuietHours, type QuietHours } from "./notify.ts";

const at = (iso: string) => Date.parse(iso);
const night = (timeZone: string, starts = "22:00", ends = "08:00"): QuietHours => ({ starts, ends, timeZone });
const look = (hours: QuietHours, now: string) => {
  const { isQuiet, until } = lookAtQuiet(hours, at(now));
  return [isQuiet, new Date(until).toISOString().replace(".000", "")];
};

it("takes only what the form sends", () => {
  const hours = night("Europe/London");
  expect(parseQuietHours({ ...hours, extra: 1 })).toEqual(hours);
  for (const wrong of [
    null,
    "22:00",
    { ...hours, starts: "24:00" },
    { ...hours, starts: "8:00" },
    { ...hours, ends: "08:60" },
    { ...hours, ends: "22:00" },
    { ...hours, ends: undefined },
    { ...hours, timeZone: "CET" },
    { ...hours, timeZone: "Europe/Nowhere" },
  ])
    expect(parseQuietHours(wrong)).toBeNull();
  expect(["everything", "mentions", "muted", "loud", null].map(parseLevel)).toEqual([
    ...["everything", "mentions", "muted"],
    ...[null, null],
  ]);
});

describe("quiet hours", () => {
  it("cross midnight, and begin and end to the minute", () => {
    const hours = night("Europe/London");
    expect(look(hours, "2026-12-23T21:59:59Z")).toEqual([false, "2026-12-23T22:00:00Z"]);
    expect(look(hours, "2026-12-23T22:00:00Z")).toEqual([true, "2026-12-24T08:00:00Z"]);
    expect(look(hours, "2026-12-24T03:00:00Z")).toEqual([true, "2026-12-24T08:00:00Z"]);
    expect(look(hours, "2026-12-24T08:00:00Z")).toEqual([false, "2026-12-24T22:00:00Z"]);
  });

  it("can lie within a day, and follow the clock of their zone", () => {
    const nap = night("Asia/Tokyo", "13:00", "15:00");
    expect(look(nap, "2026-12-23T04:30:00Z")).toEqual([true, "2026-12-23T06:00:00Z"]);
    expect(look(nap, "2026-12-23T13:30:00Z")).toEqual([false, "2026-12-24T04:00:00Z"]);
  });

  it("move a time that the clocks skip forward an hour", () => {
    // 01:00 becomes 02:00 in London that night.
    expect(look(night("Europe/London", "22:00", "01:30"), "2027-03-28T00:30:00Z")).toEqual([
      true,
      "2027-03-28T01:30:00Z",
    ]);
    expect(wallTime(at("2027-03-28T01:30:00Z"), "Europe/London")).toBe("2027-03-28T02:30");
    expect(look(night("Europe/London", "01:30", "06:00"), "2027-03-28T01:29:00Z")).toEqual([
      false,
      "2027-03-28T01:30:00Z",
    ]);
  });

  it("take the first of a time that happens twice", () => {
    // 02:00 becomes 01:00 in London that night, so 01:30 is at 00:30Z and again at 01:30Z.
    expect(look(night("Europe/London", "22:00", "01:30"), "2026-10-25T00:29:00Z")).toEqual([
      true,
      "2026-10-25T00:30:00Z",
    ]);
    expect(look(night("Europe/London", "22:00", "01:30"), "2026-10-25T01:29:00Z")[0]).toBe(false);
    expect(look(night("Europe/London", "01:30", "06:00"), "2026-10-25T00:30:00Z")).toEqual([
      true,
      "2026-10-25T06:00:00Z",
    ]);
  });

  it("leave a night out when a clock change leaves nothing of them", () => {
    // 01:30 moves to 02:30, after the end.
    expect(look(night("Europe/London", "01:30", "02:15"), "2027-03-28T00:00:00Z")).toEqual([
      false,
      "2027-03-29T00:30:00Z",
    ]);
  });
});

const MINUTE = 60_000;
const DAY = 24 * 60 * MINUTE;
const zones = fc.constantFrom(
  ...["Europe/London", "Europe/Dublin", "America/New_York", "America/St_Johns", "Australia/Lord_Howe", "Africa/Cairo"],
  ...["Asia/Jerusalem", "Asia/Kathmandu", "Pacific/Chatham", "America/Nuuk", "Atlantic/Azores", "UTC"],
);
const times = fc
  .integer({ min: 0, max: 24 * 60 - 1 })
  .map((minute) => new Date(minute * MINUTE).toISOString().slice(11, 16));
const minutesOf = (time: string) => Number(time.slice(0, 2)) * 60 + Number(time.slice(3));
const someHours = fc
  .record({ starts: times, ends: times, timeZone: zones })
  .filter(({ starts, ends }) => starts !== ends);
/** Any minute of two years, and more often one around a clock change. */
const moments = fc
  .oneof(
    fc.integer({ min: at("2026-09-01T00:00Z") / MINUTE, max: at("2028-09-01T00:00Z") / MINUTE }),
    fc
      .tuple(
        fc.constantFrom(
          "2026-10-25",
          "2026-11-01",
          "2027-03-14",
          "2027-03-26",
          "2027-03-28",
          "2027-04-04",
          "2027-04-30",
          "2027-10-29",
        ),
        fc.integer({ min: -36 * 60, max: 36 * 60 }),
      )
      .map(([day, minutes]) => at(`${day}T00:00Z`) / MINUTE + minutes),
  )
  .map((minute) => minute * MINUTE);

describe("quiet hours, whatever they are and whenever it is", () => {
  /** The clocks stay the same from two days before until two days after. */
  const isSteady = (zone: string, now: number) => {
    const offset = (moment: number) => at(`${wallTime(moment, zone)}:00Z`) - moment;
    return [-2, -1, 1, 2].every((days) => offset(now + days * DAY) === offset(now));
  };

  it("are on exactly when the clock says so, away from clock changes", () => {
    fc.assert(
      fc.property(someHours, moments, (hours, now) => {
        fc.pre(isSteady(hours.timeZone, now));
        const { isQuiet, until } = lookAtQuiet(hours, now);
        const [time, starts, ends] = [wallTime(now, hours.timeZone).slice(11), hours.starts, hours.ends];
        expect(isQuiet).toBe(starts < ends ? starts <= time && time < ends : time >= starts || time < ends);
        expect(wallTime(until, hours.timeZone).slice(11)).toBe(isQuiet ? ends : starts);
      }),
      { numRuns: 1000 },
    );
  });

  it("stay as they are until the moment they name, and change then", () => {
    fc.assert(
      fc.property(
        someHours,
        moments,
        fc.double({ min: 0, max: 1, noNaN: true, maxExcluded: true }),
        (hours, now, part) => {
          // Nearly a whole day of them can run into the next one on the night of a change.
          const length = (minutesOf(hours.ends) - minutesOf(hours.starts) + 24 * 60) % (24 * 60);
          fc.pre(length <= 22 * 60);
          const { isQuiet, until } = lookAtQuiet(hours, now);
          expect(until).toBeGreaterThan(now);
          expect(until - now).toBeLessThanOrEqual(3 * DAY);
          expect(lookAtQuiet(hours, now + Math.floor((until - now) * part))).toEqual({ isQuiet, until });
          expect(lookAtQuiet(hours, until).isQuiet).toBe(!isQuiet);
        },
      ),
      { numRuns: 2000 },
    );
  });
});
