import * as fc from "fast-check";
import { describe, expect, it } from "vitest";
import { readImageFile } from "./image-file.ts";
import {
  app1,
  append,
  exif,
  gif,
  GPS,
  image,
  jpeg,
  ORIENTATION,
  png,
  pngChunk,
  webp,
  webpChunk,
} from "./image-testing.ts";
import { IMAGE_TYPES } from "./image-type.ts";

const XMP = "http://ns.adobe.com/xap/1.0/\0";
const PLACE = "<rdf exif:GPSLatitude='51,30N'/>";

it.each(IMAGE_TYPES)("reads the size of %s", (type) => {
  expect(readImageFile(image[type](2048, 1365))).toEqual({ type, width: 2048, height: 1365, tellsPlace: false });
});

it.each(["VP8 ", "VP8L", "VP8X"] as const)("reads the size of a WebP that starts with %s", (kind) => {
  expect(readImageFile(webp(1601, 799, kind))).toMatchObject({ width: 1601, height: 799, tellsPlace: false });
});

describe("where a photo was taken", () => {
  it.each([
    ["Exif in a JPEG", jpeg(9, 9, app1("Exif\0\0", exif(GPS)))],
    ["XMP in a JPEG", jpeg(9, 9, app1(XMP, PLACE))],
    ["XMP in pieces", jpeg(9, 9, app1("http://ns.adobe.com/xmp/extension/\0", "…"))],
    ["Exif that can't be read", jpeg(9, 9, app1("Exif\0\0", "MM\0*\xff\xff\xff\xff"))],
    ["a second photo after the first", append(jpeg(9, 9), jpeg(9, 9))],
    ["Exif after the picture in a PNG", png(9, 9, pngChunk("eXIf", exif(GPS)))],
    ["XMP in a PNG", png(9, 9, pngChunk("iTXt", "XML:com.adobe.xmp\0\0\0\0\0", PLACE))],
    ["compressed text in a PNG", png(9, 9, pngChunk("iTXt", "XML:com.adobe.xmp\0\x01\0\0\0", "x"))],
    ["Exif as digits in a PNG", png(9, 9, pngChunk("tEXt", "Raw profile type exif\0", "4d4d"))],
    ["Exif after the picture in a WebP", webp(9, 9, "VP8X", webpChunk("EXIF", exif(GPS)))],
    ["XMP in a WebP", webp(9, 9, "VP8X", webpChunk("XMP ", PLACE))],
    ["something after a WebP", append(webp(9, 9), "more")],
    ["XMP in a GIF", gif(9, 9, PLACE)],
  ])("is noticed: %s", (_name, file) => {
    expect(readImageFile(file)).toMatchObject({ width: 9, height: 9, tellsPlace: true });
  });

  it.each([
    ["Exif without it, as Safari writes", jpeg(9, 9, app1("Exif\0\0", exif(ORIENTATION)))],
    ["XMP without it", jpeg(9, 9, app1(XMP, "<rdf/>"))],
    ["plain text in a PNG", png(9, 9, pngChunk("tEXt", "Software\0", "a browser"))],
    ["zeros after the end", append(jpeg(9, 9), [0, 0])],
    ["XMP in a GIF from an editor", gif(9, 9, "<xmp:CreatorTool>")],
  ])("isn't seen in %s", (_name, file) => {
    expect(readImageFile(file)).toMatchObject({ tellsPlace: false });
  });
});

it.each([
  ["HTML", new TextEncoder().encode("<!doctype html>")],
  ["only a signature", Uint8Array.of(0xff, 0xd8, 0xff)],
  ["no width", png(0, 9)],
  ["a WebP without a picture", append("RIFF", [18, 0, 0, 0], "WEBPVP8X", [10, 0, 0, 0], new Uint8Array(10))],
])("refuses %s", (_name, file) => {
  expect(readImageFile(file)).toBeNull();
});

it("refuses a JPEG, PNG or WebP that was cut off anywhere", () => {
  for (const file of [jpeg(9, 9), png(9, 9), webp(9, 9)])
    for (let length = 0; length < file.length; length++)
      expect(readImageFile(file.subarray(0, length)), String(length)).toBeNull();
});

it("comes to an end, whatever the file holds", () => {
  fc.assert(
    fc.property(
      fc.constantFrom(...IMAGE_TYPES),
      fc.array(fc.tuple(fc.nat(60), fc.nat(255)), { maxLength: 8 }),
      fc.uint8Array({ maxLength: 60 }),
      (type, changes, more) => {
        const file = append(image[type](9, 9), more);
        for (const [at, value] of changes) if (at < file.length) file[at] = value;
        readImageFile(file);
      },
    ),
    { numRuns: 2000 },
  );
});
