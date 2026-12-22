import { changeClubs } from "@/lib/change-clubs";
import { joinClub } from "@/lib/db/clubs";

/** `{ code }` from an invite link. */
export const POST = (request: Request) =>
  changeClubs(request, ({ code }) => (typeof code === "string" ? (tx) => joinClub(tx, code) : null));
