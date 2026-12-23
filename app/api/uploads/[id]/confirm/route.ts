import { after } from "next/server";
import { withPhotos } from "@/lib/change-photos";
import { deleteWaitingFiles } from "@/lib/storage";

/** Both files are uploaded. Answers with the `photo`, which can then be sent. Asking again gives the same one. */
export async function POST(request: Request, { params }: RouteContext<"/api/uploads/[id]/confirm">) {
  const { id } = await params;
  const response = await withPhotos(request, () => (photos) => photos.confirm(id));
  // Also when the photo was refused: its files go then.
  if (response.ok || response.status === 409) after(deleteWaitingFiles);
  return response;
}
