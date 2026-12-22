import { guestData } from "@/lib/source/guest/data";

/** Built once: nothing in it depends on who asks. */
export function GET() {
  return Response.json(guestData());
}
