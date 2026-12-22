import { describe, expect, it } from "vitest";
import { findProblems } from "./gate.mjs";

const needs = (outputs, results, changes = "success") => ({
  changes: { result: changes, outputs },
  ...Object.fromEntries(Object.entries(results).map(([job, result]) => [job, { result }])),
});

describe("findProblems", () => {
  it("passes when needed jobs succeed and the rest are skipped", () => {
    expect(findProblems(needs({ static: "true", e2e: "false" }, { static: "success", e2e: "skipped" }))).toEqual([]);
  });

  it.each(["skipped", "failure", "cancelled"])("fails when a needed job is %s", (result) => {
    expect(findProblems(needs({ static: "true" }, { static: result }))).toHaveLength(1);
  });

  it("fails when the classifier fails, even if every job was skipped", () => {
    expect(findProblems(needs({}, { static: "skipped" }, "failure"))).toEqual(["changes: failure"]);
  });

  it("fails when the classifier doesn't know a job", () => {
    expect(findProblems(needs({}, { static: "skipped" }))).toHaveLength(1);
  });

  it("fails on empty input", () => {
    expect(findProblems({})).toEqual(["changes: missing"]);
  });
});
