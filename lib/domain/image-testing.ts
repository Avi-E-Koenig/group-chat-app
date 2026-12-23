import type { ImageType } from "./image-type.ts";

/** Small made-up image files for tests: the right structure, without a real picture. */

const text = (value: string) => Uint8Array.from(value, (character) => character.charCodeAt(0));
const join = (...parts: (string | number[] | Uint8Array)[]) =>
  Uint8Array.from(parts.flatMap((part) => [...(typeof part === "string" ? text(part) : part)]));
const be = (value: number, bytes: number) =>
  Array.from({ length: bytes }, (_, i) => (value >>> (8 * (bytes - 1 - i))) & 255);
const le = (value: number, bytes: number) => be(value, bytes).reverse();

const segment = (marker: number, data: Uint8Array) => join([0xff, marker], be(data.length + 2, 2), data);
const chunk = (name: string, data: Uint8Array) => join(be(data.length, 4), name, data, be(0, 4));
const riff = (name: string, data: Uint8Array) => join(name, le(data.length, 4), data, data.length % 2 ? [0] : []);

/** An Exif block with one entry. 0x8825 points to where a photo was taken, 0x0112 is how the phone was held. */
export const exif = (tag: number) =>
  join("MM\0*", be(8, 4), be(1, 2), be(tag, 2), be(4, 2), be(1, 4), be(26, 4), be(0, 4));
export const GPS = 0x8825;
export const ORIENTATION = 0x0112;

/** With `extra` between the header and the picture. */
export const jpeg = (width: number, height: number, ...extra: Uint8Array[]) =>
  join(
    [0xff, 0xd8],
    ...extra,
    segment(0xc0, join([8], be(height, 2), be(width, 2), [1, 1, 0x11, 0])),
    segment(0xda, join([1, 1, 0, 0, 63, 0])),
    // Both forms of 0xff that don't end the picture.
    [12, 0xff, 0, 34, 0xff, 0xd0, 56, 0xff, 0xd9],
  );
export const app1 = (...parts: (string | Uint8Array)[]) => segment(0xe1, join(...parts));

export const png = (width: number, height: number, ...late: Uint8Array[]) =>
  join(
    "\x89PNG\r\n\x1a\n",
    chunk("IHDR", join(be(width, 4), be(height, 4), [8, 2, 0, 0, 0])),
    chunk("IDAT", join([1, 2, 3])),
    ...late,
    chunk("IEND", join()),
  );
export const pngChunk = (name: string, ...parts: (string | Uint8Array)[]) => chunk(name, join(...parts));

/** Lossy, lossless, or with the header that announces more parts. */
export function webp(width: number, height: number, kind: "VP8 " | "VP8L" | "VP8X" = "VP8 ", ...late: Uint8Array[]) {
  const lossy = riff("VP8 ", join([0, 0, 0, 0x9d, 1, 0x2a], le(width, 2), le(height, 2)));
  const parts = {
    "VP8 ": lossy,
    VP8L: riff("VP8L", join([0x2f], le((width - 1) | ((height - 1) << 14), 4))),
    VP8X: join(riff("VP8X", join([0, 0, 0, 0], le(width - 1, 3), le(height - 1, 3))), lossy),
  };
  const body = join("WEBP", parts[kind], ...late);
  return join("RIFF", le(body.length, 4), body);
}
export const webpChunk = (name: string, ...parts: (string | Uint8Array)[]) => riff(name, join(...parts));

export const gif = (width: number, height: number, extra = "") =>
  join("GIF89a", le(width, 2), le(height, 2), [0, 0, 0], extra, ";");

export const image: Record<ImageType, (width: number, height: number) => Uint8Array> = {
  "image/jpeg": jpeg,
  "image/png": png,
  "image/webp": webp,
  "image/gif": gif,
};

export const append = join;
