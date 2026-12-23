import { expect, it } from "vitest";
import { MAX_PAGE } from "@/lib/domain/chat";
import { repliesTitle } from "./thread-summary";

it("calls the replies the latest only where they are", () => {
  expect(repliesTitle({ count: MAX_PAGE, hasEarlier: true }, false)).toBe(`The latest ${MAX_PAGE} replies`);
  expect(repliesTitle({ count: MAX_PAGE, hasEarlier: true }, true)).toBe("Replies");
  expect(repliesTitle({ count: 4, hasEarlier: false }, true)).toBe("4 replies");
  expect(repliesTitle({ count: 0, hasEarlier: false }, false)).toBe("Replies");
});
