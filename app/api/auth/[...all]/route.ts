import { after } from "next/server";
import { getAuth } from "@/lib/auth";
import { revokeWaiting } from "@/lib/realtime/server";

export const GET = (request: Request) => getAuth().handler(request);

export async function POST(request: Request) {
  const response = await getAuth().handler(request);
  // The outbox row was written along with the sign-out. This only makes it happen now instead of at the next sweep.
  if (response.ok && new URL(request.url).pathname.endsWith("/sign-out")) after(revokeWaiting);
  return response;
}
