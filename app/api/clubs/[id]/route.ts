import { changeClubs } from "@/lib/change-clubs";
import { editClub } from "@/lib/db/clubs";
import { parseClubDetails } from "@/lib/domain/club";

export async function PATCH(request: Request, { params }: RouteContext<"/api/clubs/[id]">) {
  const { id } = await params;
  return changeClubs(request, (body) => {
    const details = parseClubDetails(body);
    return details && ((tx) => editClub(tx, id, details));
  });
}
