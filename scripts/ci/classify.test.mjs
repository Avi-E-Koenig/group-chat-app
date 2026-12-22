import { describe, expect, it } from "vitest";
import { classify } from "./classify.mjs";

describe("classify", () => {
  it.each([
    ["docs only", ["docs/plan/architecture.md", "README.md"], { static: false, e2e: false }],
    ["app code", ["app/page.tsx"], { static: true, e2e: true }],
    ["docs mixed with app code", ["README.md", "app/page.tsx"], { static: true, e2e: true }],
    ["unit tests only", ["lib/domain/reduce.test.ts"], { static: true, e2e: false }],
    ["the lockfile", ["pnpm-lock.yaml"], { static: true, e2e: true }],
    ["the workflow itself", [".github/workflows/ci.yml"], { static: true, e2e: true }],
    ["an unknown file", ["something.new"], { static: true, e2e: true }],
  ])("%s", (_name, files, expected) => {
    expect(classify(files)).toEqual(expected);
  });
});
