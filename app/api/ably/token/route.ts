import { after } from "next/server";
import { getSessionOf } from "@/lib/auth";
import { issueLiveToken, revokeWaiting } from "@/lib/realtime/server";

export async function GET(request: Request) {
  const session = await getSessionOf(request.headers.get("x-viewer"));
  const token = session && (await issueLiveToken(session));
  if (!token) return Response.json({ error: "Signed out" }, { status: 401, headers: NO_STORE });
  if (token === "full") return Response.json({ refusal: "live-full" }, { status: 409, headers: NO_STORE });
  // Any traffic is a chance to finish a revocation that failed earlier.
  after(revokeWaiting);
  return Response.json(token, { headers: NO_STORE });
}

const NO_STORE = { "cache-control": "no-store" };
