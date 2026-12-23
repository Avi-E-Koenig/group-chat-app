import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { AWAY_AFTER_MS, watchIdle } from "./idle.ts";

const page = Object.assign(new EventTarget(), { visibilityState: "visible" });
beforeEach(() => {
  vi.useFakeTimers();
  vi.stubGlobal("window", new EventTarget());
  vi.stubGlobal("document", page);
});
let stop = () => {};
afterEach(() => {
  stop();
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

function watch() {
  const heard: boolean[] = [];
  stop = watchIdle((isAway) => heard.push(isAway));
  return heard;
}
const touch = (sign = "pointermove") => window.dispatchEvent(new Event(sign));

it("is away five minutes after the last sign of someone, and back with the next", () => {
  const heard = watch();
  vi.advanceTimersByTime(AWAY_AFTER_MS - 1);
  touch();
  vi.advanceTimersByTime(AWAY_AFTER_MS - 1);
  expect(heard).toEqual([]);
  vi.advanceTimersByTime(1);
  expect(heard).toEqual([true]);
  touch("keydown");
  touch("keydown");
  expect(heard).toEqual([true, false]);
  vi.advanceTimersByTime(AWAY_AFTER_MS);
  expect(heard).toEqual([true, false, true]);
});

it("counts coming back to the tab, but not leaving it", () => {
  const heard = watch();
  vi.advanceTimersByTime(AWAY_AFTER_MS);
  page.visibilityState = "hidden";
  document.dispatchEvent(new Event("visibilitychange"));
  expect(heard).toEqual([true]);
  page.visibilityState = "visible";
  document.dispatchEvent(new Event("visibilitychange"));
  expect(heard).toEqual([true, false]);
});

it("says nothing after it was stopped", () => {
  const heard = watch();
  stop();
  vi.advanceTimersByTime(AWAY_AFTER_MS * 2);
  touch();
  expect(heard).toEqual([]);
});
