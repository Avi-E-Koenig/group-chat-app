import { getAuth } from "@/lib/auth";
import { revokeWaiting } from "@/lib/realtime/server";

/** What ends sessions, so live connections must end with them. */
const ENDS_SESSIONS = /\/(sign-out|choose-password)$/;

export const GET = (request: Request) => getAuth().handler(request);

export async function POST(request: Request) {
  const response = await getAuth().handler(request);
  // Before answering, so "signed out" is true everywhere, open tabs included. If this fails, the outbox
  // still has it for the next run.
  if (response.ok && ENDS_SESSIONS.test(new URL(request.url).pathname)) await revokeWaiting();
  return response;
}
