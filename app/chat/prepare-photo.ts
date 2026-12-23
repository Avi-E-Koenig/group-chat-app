import { readImageFile } from "@/lib/domain/image-file";
import { type ImageType, imageTypeOf } from "@/lib/domain/image-type";
import { isAsPlanned, VERSIONS } from "@/lib/domain/photo";
import type { NewPhoto } from "@/lib/source/photos";

/** Why a file can't be used, to be shown after its name. */
type Problem = { problem: string };

const UNREADABLE = "couldn’t be opened.";

/** Makes the two versions of a photo that get stored. */
export async function preparePhoto(file: File): Promise<Omit<NewPhoto, "key"> | Problem> {
  // The name and the type a file comes with say nothing.
  const type = imageTypeOf(new Uint8Array(await file.slice(0, 32).arrayBuffer()));
  if (!type) return { problem: "isn’t a photo that works here. Choose a JPEG, PNG, WebP or GIF." };
  if (file.size > VERSIONS.full.maxBytes) return { problem: "is larger than 10 MB." };
  const url = URL.createObjectURL(file);
  try {
    // An element rather than `createImageBitmap`: it turns the photo the way the phone was held, everywhere.
    const image = new Image();
    image.src = url;
    await image.decode();
    const preview = await redraw(image, VERSIONS.preview.maxSide);
    if (type === "image/gif") return (await keepGif(file, image, preview)) ?? { problem: UNREADABLE };
    const full = await redraw(image, VERSIONS.full.maxSide);
    return { type: "image/jpeg", width: full.width, height: full.height, full: full.blob, preview: preview.blob };
  } catch {
    return { problem: UNREADABLE };
  } finally {
    URL.revokeObjectURL(url);
  }
}

type Drawn = { blob: Blob; width: number; height: number };

/** Redrawing would stop it, so the file stays as it is. The server refuses the same ones. */
async function keepGif(file: File, { naturalWidth: width, naturalHeight: height }: HTMLImageElement, preview: Drawn) {
  const type: ImageType = "image/gif";
  const full = new Blob([file], { type });
  const read = readImageFile(new Uint8Array(await file.arrayBuffer()));
  if (!isAsPlanned(read, { type, bytes: full.size }, "full")) return null;
  return { type, width, height, full, preview: preview.blob };
}

/**
 * No larger than `maxSide`, and without anything else that was in the file, such as where it was taken. Always a JPEG:
 * Safari can't write WebP, and may add notes to a PNG that the server refuses. What was transparent becomes white.
 */
async function redraw(image: HTMLImageElement, maxSide: number): Promise<Drawn> {
  const scale = Math.min(1, maxSide / Math.max(image.naturalWidth, image.naturalHeight));
  const width = Math.max(1, Math.round(image.naturalWidth * scale));
  const height = Math.max(1, Math.round(image.naturalHeight * scale));
  const canvas = Object.assign(document.createElement("canvas"), { width, height });
  const context = canvas.getContext("2d")!;
  context.fillStyle = "white";
  context.fillRect(0, 0, width, height);
  context.imageSmoothingQuality = "high";
  context.drawImage(image, 0, 0, width, height);
  const blob = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, "image/jpeg", 0.85));
  if (blob?.type !== "image/jpeg") throw new Error("The browser didn’t draw it");
  return { blob, width, height };
}
