import { expect, it } from "vitest";
import { isAsPlanned, parsePlannedPhoto } from "./photo.ts";

const full = { type: "image/jpeg", bytes: 900_000 };
const preview = { type: "image/webp", bytes: 60_000 };

it("takes both sizes, and nothing else that came along", () => {
  expect(parsePlannedPhoto({ full: { ...full, name: "home.jpg" }, preview, more: 1 })).toEqual({ full, preview });
  expect(parsePlannedPhoto({ full: { ...full, type: "image/gif" }, preview })).not.toBeNull();
});

it.each([
  ["no preview", { full }],
  ["another type", { full: { ...full, type: "image/svg+xml" }, preview }],
  ["a moving preview", { full, preview: { ...preview, type: "image/gif" } }],
  ["an empty file", { full: { ...full, bytes: 0 }, preview }],
  ["half a byte", { full: { ...full, bytes: 1.5 }, preview }],
  ["a number as text", { full: { ...full, bytes: "900" }, preview }],
  ["more than 10 MB", { full: { ...full, bytes: 10 * 1024 * 1024 + 1 }, preview }],
  ["a preview of more than 3 MB", { full, preview: { ...preview, bytes: 3 * 1024 * 1024 + 1 } }],
])("refuses %s", (_name, input) => {
  expect(parsePlannedPhoto(input)).toBeNull();
});

it("compares the stored file with what was announced", () => {
  const planned = { type: "image/jpeg", bytes: 1 } as const;
  const file = { type: "image/jpeg", width: 2048, height: 1200, tellsPlace: false } as const;
  expect(isAsPlanned(file, planned, "full")).toBe(true);
  expect(isAsPlanned(file, planned, "preview")).toBe(false);
  expect(isAsPlanned({ ...file, height: 2049 }, planned, "full")).toBe(false);
  expect(isAsPlanned({ ...file, tellsPlace: true }, planned, "full")).toBe(false);
  expect(isAsPlanned({ ...file, type: "image/png" }, planned, "full")).toBe(false);
  expect(isAsPlanned(null, planned, "full")).toBe(false);
  // A GIF can't be made smaller.
  expect(isAsPlanned({ ...file, type: "image/gif", width: 4096 }, { type: "image/gif", bytes: 1 }, "full")).toBe(true);
});
