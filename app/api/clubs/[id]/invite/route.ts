import { changeClubs } from "@/lib/change-clubs";
import { resetInvite } from "@/lib/db/clubs";

/** Replaces the invite link. */
export async function POST(request: Request, { params }: RouteContext<"/api/clubs/[id]/invite">) {
  const { id } = await params;
  return changeClubs(request, () => (tx) => resetInvite(tx, id));
}
