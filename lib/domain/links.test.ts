import { expect, it } from "vitest";
import clubs from "../../data/sample-clubs.json" with { type: "json" };
import { parseBody } from "./body.ts";
import { firstLink, splitLinks } from "./links.ts";

const linksIn = (text: string) => splitLinks(text).flatMap(({ text, url }) => (url ? [text] : []));

it.each([
  ["see https://a.example/x.", ["https://a.example/x"]],
  ["(https://a.example/x), and (see https://a.example/y).", ["https://a.example/x", "https://a.example/y"]],
  ["https://a.example/Run_(sport)", ["https://a.example/Run_(sport)"]],
  ["(https://a.example/Run_(sport))", ["https://a.example/Run_(sport)"]],
  ["“https://a.example/x”!?", ["https://a.example/x"]],
  ["HTTP://A.example/X", ["HTTP://A.example/X"]],
  ["https://a.example/?q=1&b=2#top", ["https://a.example/?q=1&b=2#top"]],
  ["ftp://a.example javascript:alert(1) www.a.example a.example xhttps://a.example", []],
  ["https://a.example/\u202egpj.exe", ["https://a.example/"]],
  ["https://trusted.example@a.example/ or https://b.example/", ["https://b.example/"]],
  ["https:// https://. http://[bad", []],
])("finds the links in %j", (text, links) => {
  expect(linksIn(text)).toEqual(links);
  expect(
    splitLinks(text)
      .map((part) => part.text)
      .join(""),
  ).toBe(text);
});

it("finds the same links in the stored text as in the parts people see", () => {
  const body = "<@ann>https://a.example/<@ben> <#runs> https://b.example/x<#runs>";
  const shown = parseBody(body, new Map(), []).flatMap((part) => (part.type === "text" ? linksIn(part.text) : []));
  expect(shown).toEqual(["https://a.example/", "https://b.example/x"]);
  expect(linksIn(body)).toEqual(shown);
});

it("agrees with the sample's stored previews", () => {
  const previews = clubs.messages.flatMap((message) =>
    "linkPreview" in message && message.linkPreview ? [{ body: message.body, url: message.linkPreview.url }] : [],
  );
  expect(previews.length).toBeGreaterThan(0);
  for (const { body, url } of previews) expect(firstLink(body, [])).toBe(url);
});

it("previews only the first link, and nothing of our own", () => {
  const own = ["usuals.example"];
  expect(firstLink("https://a.example/x#part then https://b.example", own)).toBe("https://a.example/x");
  expect(firstLink("no link", own)).toBeNull();
  expect(firstLink("https://usuals.example/app then https://b.example", own)).toBeNull();
  expect(firstLink("https://USUALS.example./app", own)).toBeNull();
  expect(firstLink("https://usuals.example.evil.example/", own)).toBe("https://usuals.example.evil.example/");
});

it("stays fast on a message made to be slow", () => {
  const start = performance.now();
  for (const piece of [")", "(", ".", "https://a.b/)", "http://"]) splitLinks(`https://a.b/${piece.repeat(4000)}x`);
  splitLinks(`https://a.b/${")".repeat(100_000)}`);
  expect(performance.now() - start).toBeLessThan(1000);
});
