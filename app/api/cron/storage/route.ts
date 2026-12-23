import { after } from "next/server";
import { refuseStranger } from "@/lib/cron";
import { retryPreviews } from "@/lib/previews";
import { sweepStorage } from "@/lib/storage";

/** Deletes files that a crash or an error left behind, and photos that nobody finished uploading or sent. Then tries unfinished link previews once more. */
export async function GET(request: Request) {
  const refused = refuseStranger(request);
  if (refused) return refused;
  // They may take a while, and nobody has to wait for them.
  after(retryPreviews);
  const result = await sweepStorage();
  return Response.json(result, { status: result.failed > 0 ? 500 : 200 });
}
