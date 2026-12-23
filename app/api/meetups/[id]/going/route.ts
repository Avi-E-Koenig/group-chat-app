import { changeMeetup } from "@/lib/change-clubs";
import { setGoing } from "@/lib/db/meetups";

/** `{ on }`, for whoever is signed in. */
export async function PUT(request: Request, { params }: RouteContext<"/api/meetups/[id]/going">) {
  const { id } = await params;
  return changeMeetup(request, ({ on }) => (typeof on === "boolean" ? (tx) => setGoing(tx, id, on) : null));
}
