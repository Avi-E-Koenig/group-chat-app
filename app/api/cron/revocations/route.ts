import { forgetExpired, warnAboutLimit } from "@/lib/auth";
import { refuseStranger } from "@/lib/cron";
import { revokeWaiting } from "@/lib/realtime/server";

/** The safety net for a crash between signing out and revoking, the clean-up of what sign-in no longer needs, and an email when Ably's limit is near. */
export async function GET(request: Request) {
  const refused = refuseStranger(request);
  if (refused) return refused;
  // First, because sessions that go leave something to revoke.
  const cleaned = await forgetExpired();
  const result = await revokeWaiting();
  // Last, because a slow mail server mustn't hold up the rest.
  const warned = await warnAboutLimit();
  return Response.json(result, { status: result.failed > 0 || !cleaned || !warned ? 500 : 200 });
}
