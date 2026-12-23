import { forgetExpired } from "@/lib/auth";
import { refuseStranger } from "@/lib/cron";
import { revokeWaiting } from "@/lib/realtime/server";

/** The safety net for a crash between signing out and revoking, and the clean-up of what sign-in no longer needs. */
export async function GET(request: Request) {
  const refused = refuseStranger(request);
  if (refused) return refused;
  // First, because sessions that go leave something to revoke.
  const cleaned = await forgetExpired();
  const result = await revokeWaiting();
  return Response.json(result, { status: result.failed > 0 || !cleaned ? 500 : 200 });
}
