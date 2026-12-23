import { expect, it } from "vitest";
import { readOwnHosts } from "./own-hosts.ts";

it("knows every name this site has, on Vercel and elsewhere", () => {
  expect(readOwnHosts({ BETTER_AUTH_URL: "http://localhost:3000" })).toEqual(["localhost"]);
  expect(
    readOwnHosts({
      BETTER_AUTH_URL: "https://usuals.example",
      VERCEL_PROJECT_PRODUCTION_URL: "usuals.example",
      VERCEL_BRANCH_URL: "usuals-git-feat.vercel.app",
      VERCEL_URL: "usuals-abc.vercel.app",
    }),
  ).toEqual(["usuals.example", "usuals-git-feat.vercel.app", "usuals-abc.vercel.app"]);
  expect(readOwnHosts({ BETTER_AUTH_URL: "", VERCEL_URL: "" })).toEqual([]);
});
