import { changeMeetup } from "@/lib/change-clubs";
import { cancelMeetup } from "@/lib/db/meetups";
import { parseReason } from "@/lib/domain/meetup";

/** `{ reason }` */
export async function POST(request: Request, { params }: RouteContext<"/api/meetups/[id]/cancel">) {
  const { id } = await params;
  return changeMeetup(request, (body) => {
    const reason = parseReason(body.reason);
    return reason === null ? null : (tx) => cancelMeetup(tx, id, reason);
  });
}
