import { changeSettings } from "@/lib/change-clubs";
import { setQuietHours } from "@/lib/db/notify";
import { parseQuietHours } from "@/lib/domain/notify";

/** `{ hours: { starts, ends, timeZone } }`, or `{ hours: null }` for none. Always of whoever is signed in. */
export const PUT = (request: Request) =>
  changeSettings(request, (body) => {
    const hours = parseQuietHours(body.hours);
    return hours || body.hours === null ? (tx) => setQuietHours(tx, hours) : null;
  });
