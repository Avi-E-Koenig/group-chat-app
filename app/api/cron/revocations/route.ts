import { timingSafeEqual } from "node:crypto";
import { forgetExpired } from "@/lib/auth";
import { revokeWaiting } from "@/lib/realtime/server";

/**
 * The safety net for a crash between signing out and revoking, and the clean-up of what sign-in no longer needs.
 * Vercel Schedules sends the secret.
 */
export async function GET(request: Request) {
  const secret = process.env.CRON_SECRET;
  if (!secret) {
    // Not a 401: nothing the caller sends could work, and the schedule would fail unnoticed.
    console.error("Revocations can't run: CRON_SECRET is missing");
    return new Response(null, { status: 500 });
  }
  const given = Buffer.from(request.headers.get("authorization") ?? "");
  const wanted = Buffer.from(`Bearer ${secret}`);
  if (given.length !== wanted.length || !timingSafeEqual(given, wanted)) {
    return new Response(null, { status: 401 });
  }
  // First, because sessions that go leave something to revoke.
  const cleaned = await forgetExpired();
  const result = await revokeWaiting();
  return Response.json(result, { status: result.failed > 0 || !cleaned ? 500 : 200 });
}
