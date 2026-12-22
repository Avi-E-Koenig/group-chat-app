import { changeClubs } from "@/lib/change-clubs";
import { addToChannel, removeFromChannel } from "@/lib/db/channels";

/** `{ personId }`: yourself to join a public channel, or someone from the club. */
export async function POST(request: Request, { params }: RouteContext<"/api/channels/[id]/members">) {
  const { id } = await params;
  return changeClubs(request, ({ personId }) =>
    typeof personId === "string" ? (tx) => addToChannel(tx, id, personId) : null,
  );
}

/** `{ personId }`: yourself to leave, or someone you may take out. */
export async function DELETE(request: Request, { params }: RouteContext<"/api/channels/[id]/members">) {
  const { id } = await params;
  return changeClubs(request, ({ personId }) =>
    typeof personId === "string" ? (tx) => removeFromChannel(tx, id, personId) : null,
  );
}
