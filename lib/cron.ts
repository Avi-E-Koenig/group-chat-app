import { timingSafeEqual } from "node:crypto";

/** The answer for whoever isn't Vercel Schedules, which sends the secret. Null when it is. */
export function refuseStranger(request: Request): Response | null {
  const secret = process.env.CRON_SECRET;
  if (!secret) {
    // Not a 401: nothing the caller sends could work, and the schedule would fail unnoticed.
    console.error("Scheduled jobs can't run: CRON_SECRET is missing");
    return new Response(null, { status: 500 });
  }
  const given = Buffer.from(request.headers.get("authorization") ?? "");
  const wanted = Buffer.from(`Bearer ${secret}`);
  const isRight = given.length === wanted.length && timingSafeEqual(given, wanted);
  return isRight ? null : new Response(null, { status: 401 });
}
