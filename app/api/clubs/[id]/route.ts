import { changeClubs, tellClub } from "@/lib/change-clubs";
import { deleteClub, editClub } from "@/lib/db/clubs";
import { parseClubDetails } from "@/lib/domain/club";

export async function PATCH(request: Request, { params }: RouteContext<"/api/clubs/[id]">) {
  const { id } = await params;
  return changeClubs(request, (body) => {
    const details = parseClubDetails(body);
    return details && (async (tx) => ((await editClub(tx, id, details)) ? tellClub(tx, id) : null));
  });
}

/** With everything in it. */
export async function DELETE(request: Request, { params }: RouteContext<"/api/clubs/[id]">) {
  const { id } = await params;
  return changeClubs(request, () => (tx) => deleteClub(tx, id));
}
