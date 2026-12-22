import { changeClubs } from "@/lib/change-clubs";
import { deleteChannel, editChannel } from "@/lib/db/channels";
import { parseChannelDetails } from "@/lib/domain/club";

/** `{ name, topic }` */
export async function PATCH(request: Request, { params }: RouteContext<"/api/channels/[id]">) {
  const { id } = await params;
  return changeClubs(request, (body) => {
    const details = parseChannelDetails(body);
    return details && ((tx) => editChannel(tx, id, details));
  });
}

/** With everything in it. */
export async function DELETE(request: Request, { params }: RouteContext<"/api/channels/[id]">) {
  const { id } = await params;
  return changeClubs(request, () => (tx) => deleteChannel(tx, id));
}
