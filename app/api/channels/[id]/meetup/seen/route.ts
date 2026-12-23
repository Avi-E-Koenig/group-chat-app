import { changeClubs } from "@/lib/change-clubs";
import { seeMeetups } from "@/lib/db/meetups";

/** `{ upTo }`: they have the channel's meet-up in front of them, with the change from that time. Their other tabs hear of it. */
export async function POST(request: Request, { params }: RouteContext<"/api/channels/[id]/meetup/seen">) {
  const { id } = await params;
  return changeClubs(request, ({ upTo }) => {
    const at = typeof upTo === "string" ? Date.parse(upTo) : NaN;
    return Number.isNaN(at) ? null : async (tx) => ({ tell: await seeMeetups(tx, id, new Date(at).toISOString()) });
  });
}
