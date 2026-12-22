import { changeClubs, tellClub } from "@/lib/change-clubs";
import { joinClub } from "@/lib/db/clubs";

/** `{ code }` from an invite link. */
export const POST = (request: Request) =>
  changeClubs(request, ({ code }) => {
    if (typeof code !== "string") return null;
    return async (tx) => {
      const entry = await joinClub(tx, code);
      return entry && ("refusal" in entry ? entry : tellClub(tx, entry.clubId));
    };
  });
