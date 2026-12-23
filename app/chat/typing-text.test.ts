import { expect, it } from "vitest";
import { typingText } from "./typing-text.ts";

it("names up to three people", () => {
  expect(typingText(["Ann"])).toBe("Ann is typing…");
  expect(typingText(["Ann", "Ben"])).toBe("Ann and Ben are typing…");
  expect(typingText(["Ann", "Ben", "Cat"])).toBe("Ann, Ben and Cat are typing…");
  expect(typingText(["Ann", "Ben", "Cat", "Dan"])).toBe("Several people are typing…");
});
