import { type ImageType, imageTypeOf, startsWith } from "./image-type.ts";

/** `tellsPlace`: the file may say where it was taken, or has something in it that we can't rule that out for. */
export type ImageFile = { type: ImageType; width: number; height: number; tellsPlace: boolean };

/** What a whole image file says about itself, read without decoding the picture. Null for a broken one. */
export function readImageFile(bytes: Uint8Array): ImageFile | null {
  const type = imageTypeOf(bytes);
  if (!type) return null;
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  try {
    const { width, height, tellsPlace = false } = READERS[type](bytes, view);
    if (width < 1 || height < 1) return null;
    // XMP is plain text in all four formats.
    return { type, width, height, tellsPlace: tellsPlace || ["GPSLatitude", "GPSLongitude"].some(isIn(bytes)) };
  } catch (error) {
    // It ends before it should, or contradicts itself.
    if (error instanceof RangeError) return null;
    throw error;
  }
}

type Found = { width: number; height: number; tellsPlace?: boolean };

const READERS: Record<ImageType, (bytes: Uint8Array, view: DataView) => Found> = {
  "image/jpeg"(bytes, view) {
    let size: Found | undefined;
    let tellsPlace = false;
    for (let at = 2; ;) {
      if (view.getUint8(at) !== 0xff) throw new RangeError("Not a marker");
      const marker = view.getUint8(at + 1);
      if (marker === 0xff) {
        at++;
        continue;
      }
      if (marker === 0xd9) {
        if (!size) throw new RangeError("No picture");
        return { ...size, tellsPlace: tellsPlace || hasMore(bytes, at + 2) };
      }
      const [start, end] = [at + 4, at + 2 + view.getUint16(at + 2)];
      if (end < start) throw new RangeError("Impossible length");
      // Start of frame. The three left out are tables.
      if (marker >= 0xc0 && marker <= 0xcf && ![0xc4, 0xc8, 0xcc].includes(marker)) {
        size = { height: view.getUint16(start + 1), width: view.getUint16(start + 3) };
      }
      if (marker === 0xe1) {
        if (startsWith(bytes, start, "Exif\0\0")) tellsPlace ||= exifTellsPlace(bytes.subarray(start + 6, end));
        // XMP cut into pieces, where a search could miss a word.
        if (startsWith(bytes, start, "http://ns.adobe.com/xmp/extension/")) tellsPlace = true;
      }
      at = end;
      if (marker === 0xda) {
        // The picture itself, up to the next marker that isn't part of it.
        do at = bytes.indexOf(0xff, at) + 1;
        while (at > 0 && (bytes[at] === 0 || (bytes[at]! >= 0xd0 && bytes[at]! <= 0xd7)));
        if (at === 0) throw new RangeError("No end");
        at--;
      }
    }
  },

  "image/png"(bytes, view) {
    if (!startsWith(bytes, 12, "IHDR")) throw new RangeError("No header");
    const size = { width: view.getUint32(16), height: view.getUint32(20) };
    let tellsPlace = false;
    for (let at = 8; ;) {
      const [name, start] = [at + 4, at + 8];
      const end = start + view.getUint32(at);
      // Its checksum has to be there.
      view.getUint32(end);
      if (startsWith(bytes, name, "IEND")) return { ...size, tellsPlace: tellsPlace || hasMore(bytes, end + 4) };
      if (startsWith(bytes, name, "eXIf")) tellsPlace ||= exifTellsPlace(bytes.subarray(start, end));
      // Text that a search can't read: compressed, or Exif written as digits. No browser writes any.
      if (startsWith(bytes, name, "zTXt") || startsWith(bytes, start, "Raw profile type")) tellsPlace = true;
      if (startsWith(bytes, name, "iTXt") && bytes[bytes.indexOf(0, start) + 1] !== 0) tellsPlace = true;
      at = end + 4;
    }
  },

  "image/webp"(bytes, view) {
    const total = 8 + view.getUint32(4, true);
    let size: Found | undefined;
    let hasPicture = false;
    let tellsPlace = hasMore(bytes, total);
    for (let at = 12; at < total;) {
      const start = at + 8;
      const end = start + view.getUint32(at + 4, true);
      // Its last byte has to be there.
      if (end > start) view.getUint8(end - 1);
      if (startsWith(bytes, at, "VP8X")) {
        const uint24 = (from: number) => view.getUint16(from, true) + (view.getUint8(from + 2) << 16);
        size = { width: uint24(start + 4) + 1, height: uint24(start + 7) + 1 };
      } else if (startsWith(bytes, at, "VP8 ")) {
        size ??= { width: view.getUint16(start + 6, true) & 0x3fff, height: view.getUint16(start + 8, true) & 0x3fff };
        hasPicture = true;
      } else if (startsWith(bytes, at, "VP8L")) {
        const bits = view.getUint32(start + 1, true);
        size ??= { width: (bits & 0x3fff) + 1, height: ((bits >>> 14) & 0x3fff) + 1 };
        hasPicture = true;
      } else if (startsWith(bytes, at, "ANMF")) {
        hasPicture = true;
      } else if (startsWith(bytes, at, "EXIF")) {
        const from = startsWith(bytes, start, "Exif\0\0") ? start + 6 : start;
        tellsPlace ||= exifTellsPlace(bytes.subarray(from, end));
      }
      at = end + (end % 2);
    }
    if (!size || !hasPicture) throw new RangeError("No picture");
    return { ...size, tellsPlace };
  },

  // Phones don't take photos as GIFs, so there is only XMP to look for.
  "image/gif": (_bytes, view) => ({ width: view.getUint16(6, true), height: view.getUint16(8, true) }),
};

/** Whether the Exif block points to a GPS section. One that can't be read counts as if it did. */
function exifTellsPlace(exif: Uint8Array): boolean {
  const isLittle = startsWith(exif, 0, "II*\0");
  if (!isLittle && !startsWith(exif, 0, "MM\0*")) return true;
  const view = new DataView(exif.buffer, exif.byteOffset, exif.byteLength);
  try {
    const directory = view.getUint32(4, isLittle);
    const entries = view.getUint16(directory, isLittle);
    for (let i = 0; i < entries; i++) if (view.getUint16(directory + 2 + i * 12, isLittle) === 0x8825) return true;
    return false;
  } catch (error) {
    if (error instanceof RangeError) return true;
    throw error;
  }
}

/** Phones append things after the picture, such as a video or a second photo with its own Exif. */
const hasMore = (bytes: Uint8Array, end: number) => bytes.subarray(end).some((byte) => byte !== 0);

const isIn = (bytes: Uint8Array) => (text: string) => {
  let at = bytes.indexOf(text.charCodeAt(0));
  while (at !== -1 && !startsWith(bytes, at, text)) at = bytes.indexOf(text.charCodeAt(0), at + 1);
  return at !== -1;
};
