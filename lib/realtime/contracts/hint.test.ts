import { describe, expect, it } from "vitest";
import { parseHint, parseReadNotice, parseSettingsNotice, parseThreadTyping } from "./hint";

const hint = { type: "message", channelId: "ch_1", id: "m_1", seq: 1 };

describe("parseHint", () => {
  it("accepts a hint and drops anything extra", () => {
    expect(parseHint({ ...hint, body: "secret" })).toEqual(hint);
  });

  it("accepts news of a change", () => {
    expect(parseHint({ ...hint, type: "changed" })).toEqual({ ...hint, type: "changed" });
  });

  it("accepts news of a meet-up, whose first rev is 0", () => {
    const meetup = { type: "meetup", channelId: "ch_1", id: "u_1", rev: 0 };
    expect(parseHint({ ...meetup, title: "secret" })).toEqual(meetup);
    for (const rev of [undefined, -1, 1.5, "1"]) expect(parseHint({ ...meetup, rev })).toBeNull();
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

describe("parseReadNotice", () => {
  const notice = { type: "read", channelId: "ch_1", seq: 3 };

  it("accepts a notice and drops anything extra", () => {
    expect(parseReadNotice({ ...notice, name: "secret" })).toEqual(notice);
  });

  it.each([null, "read", hint, { ...notice, channelId: "" }, { ...notice, seq: 0 }, { ...notice, seq: "3" }])(
    "refuses %j",
    (payload) => {
      expect(parseReadNotice(payload)).toBeNull();
    },
  );
});

it("reads news of a setting, and drops what it was", () => {
  expect(parseSettingsNotice({ type: "settings", level: "muted" })).toEqual({ type: "settings" });
  for (const payload of [null, undefined, "settings", {}, { type: "read" }])
    expect(parseSettingsNotice(payload)).toBeNull();
});

describe("parseThreadTyping", () => {
  it("reads the thread, and drops anything else", () => {
    expect(parseThreadTyping({ parentId: "m_1", body: "secret" })).toEqual({ parentId: "m_1" });
    for (const payload of [null, undefined, "m_1", {}, { parentId: "" }, { parentId: 1 }])
      expect(parseThreadTyping(payload)).toBeNull();
  });
});
