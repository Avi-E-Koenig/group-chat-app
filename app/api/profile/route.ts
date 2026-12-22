import { changeClubs } from "@/lib/change-clubs";
import { editProfile } from "@/lib/db/profiles";
import { parseProfile } from "@/lib/domain/profile";

/** `{ name, avatarSeed }`, always of whoever is signed in. */
export const PATCH = (request: Request) =>
  changeClubs(request, (body) => {
    const details = parseProfile(body);
    return details && ((tx) => editProfile(tx, details));
  });
