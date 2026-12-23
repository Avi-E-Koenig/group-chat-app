import { changeMeetup } from "@/lib/change-clubs";
import { editMeetup } from "@/lib/db/meetups";
import { parseMeetup } from "@/lib/domain/meetup";

/** `{ title, place, measure, startsLocal, timeZone }` */
export async function PATCH(request: Request, { params }: RouteContext<"/api/meetups/[id]">) {
  const { id } = await params;
  return changeMeetup(request, (body) => {
    const details = parseMeetup(body);
    return details && ((tx) => editMeetup(tx, id, details));
  });
}
