import { readdirSync, readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { FIRST_PART, filesOf } from "../../e2e/parts.ts";

const specs = readdirSync("e2e").filter((file) => file.endsWith(".spec.ts"));

describe("the two halves of the browser tests", () => {
  it("names only files that exist", () => {
    expect(FIRST_PART.filter((file) => !specs.includes(file))).toEqual([]);
  });

  // The second machine has no key, so a live test there would be skipped without anyone noticing.
  it("keeps every live test on the machine with the Ably key", () => {
    const live = specs.filter((file) => readFileSync(`e2e/${file}`, "utf8").includes("process.env.ABLY_API_KEY"));
    expect(live).not.toEqual([]);
    expect(live.filter((file) => !FIRST_PART.includes(file))).toEqual([]);
  });

  it("runs everything without a part, and refuses one it doesn't know", () => {
    expect(filesOf(undefined)).toEqual({});
    expect(() => filesOf("3")).toThrow("E2E_PART");
  });
});
