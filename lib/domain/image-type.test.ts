import { expect, it } from "vitest";
import { image } from "./image-testing.ts";
import { IMAGE_TYPE_BYTES, IMAGE_TYPES, imageTypeOf } from "./image-type.ts";

const bytes = (text: string) => new TextEncoder().encode(text);

it.each(IMAGE_TYPES)("knows %s from its first bytes", (type) => {
  expect(imageTypeOf(image[type](10, 10).subarray(0, IMAGE_TYPE_BYTES))).toBe(type);
});

it.each([
  ["nothing", ""],
  ["HTML", "<!doctype html><script>alert(1)</script>"],
  ["SVG", '<svg xmlns="http://www.w3.org/2000/svg"></svg>'],
  ["a sound, which starts like WebP", "RIFF\0\0\0\0WAVE"],
  ["half a signature", "GIF8"],
  ["a signature further on", " GIF89a"],
])("refuses %s", (_name, text) => {
  expect(imageTypeOf(bytes(text))).toBeNull();
});
