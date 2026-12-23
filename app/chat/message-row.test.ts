import { expect, test } from "vitest";
import { isSameData } from "./message-row";

const message = { key: "a", body: "Hi", thread: undefined, reactions: [{ emoji: "🔥", by: ["fran"] }] };

test("a message made anew is the same while it says the same", () => {
  expect(isSameData(message, structuredClone(message))).toBe(true);
  expect(isSameData(message, { key: "a", body: "Hi", reactions: message.reactions })).toBe(true);
});

test.each([
  ["its text", { ...message, body: "Hello" }],
  ["another reaction", { ...message, reactions: [{ emoji: "🔥", by: ["fran", "nell"] }] }],
  ["no reactions any more", { ...message, reactions: undefined }],
  ["a first reply", { ...message, thread: { count: 1 } }],
  ["something it didn't have", { ...message, edited: true }],
])("a message is not the same with %s", (_what, after) => {
  expect(isSameData(message, after)).toBe(false);
  expect(isSameData(after, message)).toBe(false);
});

test("a list is not the same as an object, or as nothing", () => {
  expect(isSameData([], {})).toBe(false);
  expect(isSameData([], null)).toBe(false);
  expect(isSameData(undefined, null)).toBe(false);
});
