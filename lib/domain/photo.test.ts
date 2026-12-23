import { expect, it } from "vitest";
import { messageText } from "./body.ts";
import { isAsPlanned, parseChosenPhotos, parsePlannedPhoto, photoWords } from "./photo.ts";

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

it("takes up to four chosen photos, with or without a description", () => {
  expect(parseChosenPhotos([])).toEqual([]);
  expect(
    parseChosenPhotos([
      { id: "a", description: " Mud " },
      { id: "b", description: "  ", more: 1 },
    ]),
  ).toEqual([{ id: "a", description: "Mud" }, { id: "b" }]);
});

it.each([
  ["no list", { id: "a" }],
  ["five", Array.from({ length: 5 }, () => ({ id: "a" }))],
  ["nothing in the list", [null]],
  ["a number for an id", [{ id: 1 }]],
  ["a description that isn't text", [{ id: "a", description: 1 }]],
  ["a description of 501 characters", [{ id: "a", description: "x".repeat(501) }]],
])("refuses to send %s", (_name, input) => {
  expect(parseChosenPhotos(input)).toBeNull();
});

it("puts photos into words", () => {
  const photo = { id: "a", type: "image/jpeg", width: 1, height: 1 } as const;
  expect(photoWords([photo])).toBe("photo");
  expect(photoWords([{ ...photo, description: "Mud" }])).toBe("photo: Mud");
  expect(photoWords([photo, photo])).toBe("2 photos");
});

it("says what a message holds, with or without a text", () => {
  const photos = [{ id: "a", type: "image/jpeg", width: 1, height: 1, description: "Mud" } as const];
  const say = (body: string, some?: typeof photos) => messageText({ body, photos: some }, new Map(), []);
  expect(say("Look")).toBe("Look");
  expect(say("Look", photos)).toBe("Look (photo: Mud)");
  expect(say("", photos)).toBe("Photo: Mud");
});
