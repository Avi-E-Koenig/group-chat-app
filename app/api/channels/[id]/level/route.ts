import { changeSettings } from "@/lib/change-clubs";
import { setLevel } from "@/lib/db/notify";
import { parseLevel } from "@/lib/domain/notify";

/** `{ level }`: what of this channel, or direct message, may interrupt whoever is signed in. */
export async function PUT(request: Request, { params }: RouteContext<"/api/channels/[id]/level">) {
  const { id } = await params;
  return changeSettings(request, (body) => {
    const level = parseLevel(body.level);
    return level && ((tx) => setLevel(tx, id, level));
  });
}
