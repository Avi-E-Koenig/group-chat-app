import { after } from "next/server";
import { withPhotos } from "@/lib/change-photos";
import { deleteWaitingFiles } from "@/lib/storage";

/** Both files are uploaded. Answers with the `photo`, which can then be sent. Asking again gives the same one. */
export async function POST(request: Request, { params }: RouteContext<"/api/uploads/[id]/confirm">) {
  const { id } = await params;
  after(deleteWaitingFiles);
  return withPhotos(request, () => (photos) => photos.confirm(id));
}
