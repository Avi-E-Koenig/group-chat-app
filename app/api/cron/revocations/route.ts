import { timingSafeEqual } from "node:crypto";
import { revokeWaiting } from "@/lib/realtime/server";

/** The safety net for a crash between signing out and revoking. Vercel Schedules sends the secret. */
export async function GET(request: Request) {
  const secret = process.env.CRON_SECRET;
  const given = Buffer.from(request.headers.get("authorization") ?? "");
  const wanted = Buffer.from(`Bearer ${secret}`);
  if (!secret || given.length !== wanted.length || !timingSafeEqual(given, wanted)) {
    return new Response(null, { status: 401 });
  }
  const result = await revokeWaiting();
  return Response.json(result, { status: result.failed > 0 ? 500 : 200 });
}
