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
    // For a place that is written somewhere the readers below don't look.
    return { type, width, height, tellsPlace: tellsPlace || ["GPSLatitude", "GPSLongitude"].some(isIn(bytes)) };
  } catch (error) {
    // It ends before it should, or contradicts itself.
    if (error instanceof RangeError) return null;
    throw error;
  }
}

type Found = { width: number; height: number; tellsPlace?: boolean };

/**
 * A JPEG, PNG or WebP comes redrawn from a canvas. So XMP, which can say anything in many ways, is refused altogether.
 * Exif is read, because Safari writes some of its own. A GIF arrives as it was, so there the XMP is read.
 */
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
        // Anything else in here is XMP.
        const isExif = startsWith(bytes.subarray(start, end), 0, "Exif\0\0");
        tellsPlace ||= !isExif || exifTellsPlace(bytes.subarray(start + 6, end));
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
      if (["tEXt", "zTXt", "iTXt"].some((kind) => startsWith(bytes, name, kind))) {
        const text = bytes.subarray(start, end);
        const keywordEnd = text.indexOf(0);
        if (keywordEnd === -1) throw new RangeError("No keyword");
        const isCompressed =
          startsWith(bytes, name, "zTXt") || (startsWith(bytes, name, "iTXt") && text[keywordEnd + 1] !== 0);
        // XMP, Exif written as digits, or something we can't read. No browser compresses text.
        tellsPlace ||=
          isCompressed || ["XML:com.adobe.xmp", "Raw profile type"].some((key) => startsWith(text, 0, key));
      }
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
      } else if (startsWith(bytes, at, "XMP ")) {
        tellsPlace = true;
      }
      at = end + (end % 2);
    }
    if (!size || !hasPicture) throw new RangeError("No picture");
    return { ...size, tellsPlace };
  },

  "image/gif"(bytes, view) {
    const size = { width: view.getUint16(6, true), height: view.getUint16(8, true) };
    const afterColors = (at: number, flags: number) => (flags & 0x80 ? at + 3 * 2 ** ((flags & 7) + 1) : at);
    // Data comes in pieces with their length in front, and ends with an empty one.
    const afterPieces = (at: number) => {
      for (let length; (length = view.getUint8(at)) > 0;) at += length + 1;
      return at + 1;
    };
    let hasPicture = false;
    let tellsPlace = false;
    for (let at = afterColors(13, view.getUint8(10)); ;) {
      const block = view.getUint8(at);
      // Many real ones have something after the end, and browsers don't mind.
      if (block === 0x3b) {
        if (!hasPicture) throw new RangeError("No picture");
        return { ...size, tellsPlace };
      }
      if (block === 0x21) {
        const end = afterPieces(at + 2);
        if (startsWith(bytes, at + 1, "\xff\x0bXMP DataXMP")) tellsPlace ||= xmpTellsPlace(bytes.slice(at + 14, end));
        at = end;
      } else if (block === 0x2c) {
        // The size of the first code comes before the data.
        const data = afterColors(at + 10, view.getUint8(at + 9)) + 1;
        hasPicture ||= view.getUint8(data) > 0;
        at = afterPieces(data);
      } else {
        throw new RangeError("Unknown block");
      }
    }
  },
};

/**
 * Looks for the names that say where, whatever prefix they have. XML can't write a name with entities. Not noticed: a
 * place that somebody typed into a title, say.
 *
 * `xmp` should be plain text, ending in a way that readers of pieces find the end too. But it may also be in pieces, and
 * then a length can stand in the middle of a word. UTF-16 fits in there as well: without its zeros it reads the same.
 */
function xmpTellsPlace(xmp: Uint8Array): boolean {
  const names = /[:<](GPS[A-Za-z]+|Location[A-Za-z]*|Sublocation|City|lat|long)[\s=>/]/;
  const hasName = () => names.test(new TextDecoder("latin1").decode(xmp.filter((byte) => byte !== 0)));
  if (hasName()) return true;
  for (let at = 0, length; (length = xmp[at]); at += length + 1) xmp[at] = 0;
  return hasName();
}

/** Pointers from one Exif directory to others: Exif, Interop and pictures inside. */
const EXIF_LINKS = [0x8769, 0xa005, 0x014a];
/** Where it was taken, XMP, and the maker's own notes, which nobody can read. */
const EXIF_REFUSED = [0x8825, 0x02bc, 0x927c];
/** Real files have up to five. */
const MAX_EXIF_DIRECTORIES = 16;

/** Whether any directory of the Exif block may say where. One that can't be read counts as if it did. */
function exifTellsPlace(exif: Uint8Array): boolean {
  const isLittle = startsWith(exif, 0, "II*\0");
  if (!isLittle && !startsWith(exif, 0, "MM\0*")) return true;
  const view = new DataView(exif.buffer, exif.byteOffset, exif.byteLength);
  const uint32 = (at: number) => view.getUint32(at, isLittle);
  try {
    // A set visits what is added on the way, and nothing twice.
    const directories = new Set([uint32(4)]);
    for (const directory of directories) {
      if (directories.size > MAX_EXIF_DIRECTORIES) return true;
      const end = directory + 2 + view.getUint16(directory, isLittle) * 12;
      for (let entry = directory + 2; entry < end; entry += 12) {
        const tag = view.getUint16(entry, isLittle);
        if (EXIF_REFUSED.includes(tag)) return true;
        if (!EXIF_LINKS.includes(tag)) continue;
        // One is stored in the entry itself, and several somewhere else.
        const count = uint32(entry + 4);
        if (count > MAX_EXIF_DIRECTORIES) return true;
        for (let i = 0; i < count; i++) directories.add(uint32((count === 1 ? entry + 8 : uint32(entry + 8)) + i * 4));
      }
      const next = uint32(end);
      if (next !== 0) directories.add(next);
    }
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
