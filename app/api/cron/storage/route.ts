import { refuseStranger } from "@/lib/cron";
import { sweepStorage } from "@/lib/storage";

/** Deletes files that a crash or an error left behind, and photos that nobody finished uploading or sent. */
export async function GET(request: Request) {
  const refused = refuseStranger(request);
  if (refused) return refused;
  const result = await sweepStorage();
  return Response.json(result, { status: result.failed > 0 ? 500 : 200 });
}
