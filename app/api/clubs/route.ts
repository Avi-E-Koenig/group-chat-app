import { getSessionOf } from "@/lib/auth";
import { answer, changeClubs, tellClub } from "@/lib/change-clubs";
import { withUser } from "@/lib/db";
import { createClub, readClubs } from "@/lib/db/clubs";
import { SNAPSHOT } from "@/lib/db/messages";
import { parseClubDetails } from "@/lib/domain/club";

/** Their clubs, with the channels and people in them. */
export async function GET(request: Request) {
  const session = await getSessionOf(request.headers.get("x-viewer"));
  if (!session) return answer({ error: "Signed out" }, 401);
  return answer(await withUser(session.userId, readClubs, SNAPSHOT));
}

export const POST = (request: Request) =>
  changeClubs(request, (body) => {
    const details = parseClubDetails(body);
    return (
      details &&
      (async (tx) => {
        const entry = await createClub(tx, details);
        return entry && ("refusal" in entry ? entry : tellClub(tx, entry.clubId));
      })
    );
  });
