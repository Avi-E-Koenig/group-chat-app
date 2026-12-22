import { describe, expect, it } from "vitest";
import { parseHint } from "./hint";

const hint = { type: "message", channelId: "ch_1", id: "m_1", seq: 1 };

describe("parseHint", () => {
  it("accepts a hint and drops anything extra", () => {
    expect(parseHint({ ...hint, body: "secret" })).toEqual(hint);
  });

  it.each([
    ["nothing", undefined],
    ["null", null],
    ["a string", "message"],
    ["an unknown type", { ...hint, type: "future" }],
    ["no channel", { ...hint, channelId: undefined }],
    ["an empty id", { ...hint, id: "" }],
    ["seq 0", { ...hint, seq: 0 }],
    ["a fractional seq", { ...hint, seq: 1.5 }],
    ["seq as a string", { ...hint, seq: "1" }],
    ["NaN", { ...hint, seq: Number.NaN }],
  ])("refuses %s", (_name, payload) => {
    expect(parseHint(payload)).toBeNull();
  });
});
