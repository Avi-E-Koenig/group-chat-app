import { after } from "next/server";
import { getSessionOf } from "@/lib/auth";
import { withUser } from "@/lib/db";
import { markRead } from "@/lib/db/messages";
import { announceRead } from "@/lib/realtime/server";

/**
 * `{ seq }` is the newest message they have seen. The answer is the same for a channel they aren't in, so it says
 * nothing about which ones exist. Other sites can't call it: the `x-viewer` header needs a permission they don't get.
 */
export async function POST(request: Request, { params }: RouteContext<"/api/channels/[id]/read">) {
  const session = await getSessionOf(request.headers.get("x-viewer"));
  if (!session) return new Response(null, { status: 401 });

  const body: unknown = await request.json().catch(() => null);
  const seq = typeof body === "object" && body !== null && "seq" in body ? body.seq : null;
  if (typeof seq !== "number" || !Number.isInteger(seq) || seq < 1 || seq > 2 ** 31 - 1) {
    return new Response(null, { status: 400 });
  }

  const { id } = await params;
  const moved = await withUser(session.userId, (tx) => markRead(tx, id, seq));
  if (moved !== null) after(() => announceRead(session.userId, { type: "read", channelId: id, seq: moved }));
  return new Response(null, { status: 204 });
}
