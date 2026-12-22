import { after } from "next/server";
import { getSession } from "@/lib/auth";
import { issueLiveToken, revokeWaiting } from "@/lib/realtime/server";

export async function GET() {
  const session = await getSession();
  const token = session && (await issueLiveToken(session));
  if (!token) return Response.json({ error: "Signed out" }, { status: 401, headers: NO_STORE });
  // Any traffic is a chance to finish a revocation that failed earlier.
  after(revokeWaiting);
  return Response.json(token, { headers: NO_STORE });
}

const NO_STORE = { "cache-control": "no-store" };
