import { getAuth } from "@/lib/auth";
import { revokeWaiting } from "@/lib/realtime/server";

/** What ends sessions, so live connections must end with them. */
const ENDS_SESSIONS = /\/(sign-out|choose-password)$/;
/** Where a provider sends people back to. A page for them, not an answer for a script. */
const CALLBACK = /\/callback\/[^/]+$/;

export async function GET(request: Request) {
  const response = await getAuth().handler(request);
  if (response.status < 400 || !CALLBACK.test(new URL(request.url).pathname)) return response;
  const error = response.status === 429 ? "too_many_attempts" : "unknown";
  return new Response(null, { status: 303, headers: { location: `/sign-in?error=${error}` } });
}

export async function POST(request: Request) {
  const response = await getAuth().handler(request);
  // Before answering, so "signed out" is true everywhere, open tabs included. If this fails, the outbox
  // still has it for the next run.
  if (response.ok && ENDS_SESSIONS.test(new URL(request.url).pathname)) await revokeWaiting();
  return response;
}
