import { changeMeetup } from "@/lib/change-clubs";
import { planMeetup } from "@/lib/db/meetups";
import { parseMeetup } from "@/lib/domain/meetup";

/** `{ title, place, measure, startsLocal, timeZone }` */
export async function POST(request: Request, { params }: RouteContext<"/api/channels/[id]/meetup">) {
  const { id } = await params;
  return changeMeetup(request, (body) => {
    const details = parseMeetup(body);
    return details && ((tx) => planMeetup(tx, id, details));
  });
}
