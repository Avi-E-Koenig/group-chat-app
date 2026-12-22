import { changeClubs } from "@/lib/change-clubs";
import { createChannel } from "@/lib/db/channels";
import { parseChannelDetails } from "@/lib/domain/club";

/** `{ name, topic, isPrivate }`. Private or not is final. */
export async function POST(request: Request, { params }: RouteContext<"/api/clubs/[id]/channels">) {
  const { id } = await params;
  return changeClubs(request, (body) => {
    const details = parseChannelDetails(body);
    const { isPrivate } = body;
    return details && typeof isPrivate === "boolean" ? (tx) => createChannel(tx, id, details, isPrivate) : null;
  });
}
