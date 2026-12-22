import { changeClubs, tellClub } from "@/lib/change-clubs";
import { resetInvite } from "@/lib/db/clubs";

/** Replaces the invite link. */
export async function POST(request: Request, { params }: RouteContext<"/api/clubs/[id]/invite">) {
  const { id } = await params;
  return changeClubs(request, () => async (tx) => ((await resetInvite(tx, id)) ? tellClub(tx, id) : null));
}
