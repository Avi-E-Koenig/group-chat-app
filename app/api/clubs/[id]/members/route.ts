import { changeClubs } from "@/lib/change-clubs";
import { removeFromClub, setRole } from "@/lib/db/clubs";

/** `{ personId, role }` */
export async function PATCH(request: Request, { params }: RouteContext<"/api/clubs/[id]/members">) {
  const { id } = await params;
  return changeClubs(request, ({ personId, role }) =>
    typeof personId === "string" && (role === "admin" || role === "member")
      ? (tx) => setRole(tx, id, personId, role)
      : null,
  );
}

/** `{ personId, resetLink }`: yourself to leave, or someone you may take out. */
export async function DELETE(request: Request, { params }: RouteContext<"/api/clubs/[id]/members">) {
  const { id } = await params;
  return changeClubs(request, ({ personId, resetLink }) =>
    typeof personId === "string" && typeof resetLink === "boolean"
      ? (tx) => removeFromClub(tx, id, personId, resetLink)
      : null,
  );
}
