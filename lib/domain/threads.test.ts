import { expect, it } from "vitest";
import { summarizeThreads } from "./threads.ts";

const reply = (authorId: string, minute: number, extra = {}) => ({
  authorId,
  createdAt: `2027-01-10T10:0${minute}:00.000Z`,
  deleted: false,
  parentId: "a",
  ...extra,
});

it("counts the replies, and names whoever wrote last first", () => {
  const rows = [
    reply("ann", 0, { parentId: undefined }),
    reply("ben", 1),
    reply("cat", 2),
    reply("dan", 3, { parentId: "b" }),
    reply("ben", 4),
    reply("ann", 5, { deleted: true }),
  ];
  expect(Object.fromEntries(summarizeThreads(rows))).toEqual({
    a: { count: 3, authorIds: ["ben", "cat"], lastAt: "2027-01-10T10:04:00.000Z" },
    b: { count: 1, authorIds: ["dan"], lastAt: "2027-01-10T10:03:00.000Z" },
  });
});

it("says nothing of a thread whose replies were all deleted", () => {
  expect(summarizeThreads([reply("ann", 1, { deleted: true })]).size).toBe(0);
});
