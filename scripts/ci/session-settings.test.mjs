import { describe, expect, it } from "vitest";
import { findSessionSettings } from "./session-settings.mjs";

describe("findSessionSettings", () => {
  it.each([
    "select set_config('app.user_id', $1, true)",
    "sql`select set_config('app.user_id', ${String(userId)}, true)`",
    "set_config(\n  'app.user_id',\n  $1,\n  true\n)",
    "SET LOCAL app.user_id = '1'",
    "update users set session_count = 1",
  ])("allows %s", (source) => {
    expect(findSessionSettings(source)).toEqual([]);
  });

  it.each([
    "select set_config('app.user_id', $1, false)",
    "set_config('app.user_id', $1, isLocal)",
    "SET_CONFIG('app.user_id', $1, FALSE)",
    "SET app.user_id = '1'",
    "set app.user_id to '1'",
    "SET SESSION app.user_id = '1'",
    "SET SESSION statement_timeout = 0",
  ])("rejects %s", (source) => {
    expect(findSessionSettings(source)).toHaveLength(1);
  });

  it("reports the line", () => {
    expect(findSessionSettings("a\nb\nSET app.user_id = '1'")[0]?.line).toBe(3);
  });
});
