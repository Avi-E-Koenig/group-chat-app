import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { followQuiet } from "./follow-quiet.ts";

const MINUTE = 60_000;
const EIGHT = "2026-12-24T08:00:00Z";
const NINE = "2026-12-24T09:00:00Z";
const page = Object.assign(new EventTarget(), { visibilityState: "visible" });

beforeEach(() => {
  vi.useFakeTimers();
  page.visibilityState = "visible";
  vi.stubGlobal("document", page);
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

function show(state: "visible" | "hidden") {
  page.visibilityState = state;
  page.dispatchEvent(new Event("visibilitychange"));
}

it("asks at once and every minute, but not while nobody looks", async () => {
  const ask = vi.fn(async (): Promise<string | null> => null);
  const tell = vi.fn();
  const stop = followQuiet(ask, tell);
  await vi.advanceTimersByTimeAsync(0);
  expect(tell).toHaveBeenLastCalledWith(null);
  ask.mockResolvedValue(EIGHT);
  await vi.advanceTimersByTimeAsync(MINUTE);
  expect(tell).toHaveBeenLastCalledWith(Date.parse(EIGHT));
  show("hidden");
  await vi.advanceTimersByTimeAsync(10 * MINUTE);
  expect(ask).toHaveBeenCalledTimes(2);
  show("visible");
  expect(ask).toHaveBeenCalledTimes(3);
  stop();
  show("visible");
  await vi.advanceTimersByTimeAsync(10 * MINUTE);
  expect(ask).toHaveBeenCalledTimes(3);
});

it("takes only the newest answer, and none after it stops", async () => {
  const answers: ((until: string | null) => void)[] = [];
  const tell = vi.fn();
  const stop = followQuiet(() => new Promise((resolve) => answers.push(resolve)), tell);
  await vi.advanceTimersByTimeAsync(MINUTE);
  answers[1]!(NINE);
  answers[0]!(EIGHT);
  await vi.advanceTimersByTimeAsync(0);
  expect(tell.mock.calls).toEqual([[Date.parse(NINE)]]);
  await vi.advanceTimersByTimeAsync(MINUTE);
  stop();
  answers[2]!(EIGHT);
  await vi.advanceTimersByTimeAsync(0);
  expect(tell).toHaveBeenCalledTimes(1);
});

it("keeps what it knew when an answer doesn't come", async () => {
  const ask = vi.fn(async () => EIGHT);
  const tell = vi.fn();
  const stop = followQuiet(ask, tell);
  await vi.advanceTimersByTimeAsync(0);
  ask.mockRejectedValueOnce(new Error("offline"));
  await vi.advanceTimersByTimeAsync(MINUTE);
  expect(tell).toHaveBeenCalledTimes(1);
  stop();
});
