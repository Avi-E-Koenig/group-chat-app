import type { ImageFile } from "./image-file.ts";
import { IMAGE_TYPES, type ImageType } from "./image-type.ts";

/** The limits are enforced in the database (`access.plan_upload`) and on the stored files. */
export const MAX_PHOTOS = 4;
export const MAX_DESCRIPTION = 500;
const MB = 1024 * 1024;

/** Every photo is stored twice: `full` for the viewer and `preview` for the conversation. A side is in pixels. */
export const VERSIONS = {
  full: { maxBytes: 10 * MB, maxSide: 2048 },
  preview: { maxBytes: 3 * MB, maxSide: 800 },
};
export type Version = keyof typeof VERSIONS;
/** A GIF keeps its size, because redrawing it would stop it. */
export const MAX_GIF_SIDE = 4096;

/** What the browser says it will upload. */
export type PlannedFile = { type: ImageType; bytes: number };
export type PlannedPhoto = Record<Version, PlannedFile>;

/** `width` and `height` are of the full size. The preview has the same shape. */
export type Photo = { id: string; type: ImageType; width: number; height: number };

/** Why a photo can't be added or shown right now. */
export const PHOTO_REFUSALS = {
  "photos-today": "You’ve added 40 photos or 40 MB today, which is the most anyone can add. Try again tomorrow.",
  "photos-seen-today": "You’ve opened as many photos as anyone can in a day. Try again tomorrow.",
  "photos-full": "There’s no room for more photos right now.",
  "photos-paused": "Photos are paused until next month.",
  "not-uploaded": "The photo didn’t arrive. Try again.",
  "being-checked": "The photo is still being checked. Try again in a moment.",
  "not-a-photo": "This photo can’t be used. Choose another one.",
};
export type PhotoRefusal = keyof typeof PHOTO_REFUSALS;

/** Null for anything the page wouldn't send. */
export function parsePlannedPhoto(input: Record<string, unknown>): PlannedPhoto | null {
  const [full, preview] = [parseFile(input.full, "full"), parseFile(input.preview, "preview")];
  // The conversation shows a still picture.
  return full && preview && preview.type !== "image/gif" ? { full, preview } : null;
}

function parseFile(input: unknown, version: Version): PlannedFile | null {
  if (typeof input !== "object" || input === null) return null;
  const { type, bytes } = input as Record<string, unknown>;
  const known = IMAGE_TYPES.find((one) => one === type);
  if (!known || !Number.isInteger(bytes)) return null;
  const size = bytes as number;
  return size >= 1 && size <= VERSIONS[version].maxBytes ? { type: known, bytes: size } : null;
}

/** Whether a stored file is what was announced. */
export function isAsPlanned(file: ImageFile | null, planned: PlannedFile, version: Version): file is ImageFile {
  if (!file || file.type !== planned.type || file.tellsPlace) return false;
  const most = file.type === "image/gif" ? MAX_GIF_SIDE : VERSIONS[version].maxSide;
  return Math.max(file.width, file.height) <= most;
}
