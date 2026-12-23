import { changeSettings } from "@/lib/change-clubs";
import { setClubMuted } from "@/lib/db/notify";

/** `{ on }`, for whoever is signed in and nobody else. */
export async function PUT(request: Request, { params }: RouteContext<"/api/clubs/[id]/mute">) {
  const { id } = await params;
  return changeSettings(request, ({ on }) => (typeof on === "boolean" ? (tx) => setClubMuted(tx, id, on) : null));
}
