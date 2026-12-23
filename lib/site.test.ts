import { expect, test } from "vitest";
import { readSiteUrl } from "./site.ts";

test("uses the site's own address, then the deployment's, then this computer", () => {
  const VERCEL_URL = "usuals-abc.vercel.app";
  expect(readSiteUrl({ BETTER_AUTH_URL: "https://usuals.example", VERCEL_URL }).href).toBe("https://usuals.example/");
  expect(readSiteUrl({ BETTER_AUTH_URL: "", VERCEL_URL }).href).toBe("https://usuals-abc.vercel.app/");
  expect(readSiteUrl({}).href).toBe("http://localhost:3000/");
});
