import { getAuth } from "@/lib/auth";
import { revokeWaiting } from "@/lib/realtime/server";

export const GET = (request: Request) => getAuth().handler(request);

export async function POST(request: Request) {
  const response = await getAuth().handler(request);
  // Before answering, so "signed out" is true everywhere. If this fails, the outbox still has it for the next run.
  if (response.ok && new URL(request.url).pathname.endsWith("/sign-out")) await revokeWaiting();
  return response;
}
