import { describe, expect, it } from "vitest";
import { inviteCodeIn, parseChannelDetails, parseClubDetails } from "./club";

describe("parseChannelDetails", () => {
  it.each([
    ["#Kit swap ", "kit-swap"],
    ["race_day-2027", "race_day-2027"],
    ["café", "café"],
    ["ריצה", "ריצה"],
  ])("tidies %s", (name, expected) =>
    expect(parseChannelDetails({ name, topic: " x " })).toEqual({ name: expected, topic: "x" }),
  );

  it.each(["", "#", "-", "a/b", "<b>", "x".repeat(41), 5])("refuses %s", (name) =>
    expect(parseChannelDetails({ name })).toBeNull(),
  );
});

it("only takes crests and colors that exist", () => {
  const details = { name: " Chess ", description: "", crest: "dice", colorPair: "plum" };
  expect(parseClubDetails(details)).toEqual({ ...details, name: "Chess" });
  for (const wrong of [
    { name: " " },
    { crest: "toString" },
    { colorPair: "neutral" },
    { description: "x".repeat(201) },
  ]) {
    expect(parseClubDetails({ ...details, ...wrong })).toBeNull();
  }
});

it("finds the code in a pasted link", () => {
  const code = "0123456789abcdef0123456789abcdef";
  for (const text of [code, ` https://usuals.example/join/${code} `, `/join/${code}/`])
    expect(inviteCodeIn(text)).toBe(code);
  for (const text of ["", code.slice(1), `https://usuals.example/${code}`]) expect(inviteCodeIn(text)).toBeNull();
});
