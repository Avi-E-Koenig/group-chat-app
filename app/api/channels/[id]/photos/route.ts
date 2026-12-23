import { withPhotos } from "@/lib/change-photos";
import { parsePlannedPhoto } from "@/lib/domain/photo";

/**
 * `{ full: { type, bytes }, preview: { type, bytes } }` is a photo in both sizes. Answers with the `uploadId` and an
 * address for each file.
 */
export async function POST(request: Request, { params }: RouteContext<"/api/channels/[id]/photos">) {
  const { id } = await params;
  return withPhotos(request, (body) => {
    const photo = parsePlannedPhoto(body);
    return photo && ((photos) => photos.plan(id, photo));
  });
}
