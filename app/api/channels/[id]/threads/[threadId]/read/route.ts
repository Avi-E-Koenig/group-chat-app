import { after } from "next/server";
import { getSessionOf } from "@/lib/auth";
import { withUser } from "@/lib/db";
import { markThreadRead } from "@/lib/db/messages";
import { announceThreadRead } from "@/lib/realtime/server";
import { readSeq } from "@/lib/read-seq";

/** `{ seq }` is the newest reply they have seen. As for a channel, the answer never says whether there is such a thread. */
export async function POST(request: Request, { params }: RouteContext<"/api/channels/[id]/threads/[threadId]/read">) {
  const session = await getSessionOf(request.headers.get("x-viewer"));
  if (!session) return new Response(null, { status: 401 });
  const seq = await readSeq(request);
  if (seq === null) return new Response(null, { status: 400 });

  const { threadId } = await params;
  const moved = await withUser(session.userId, (tx) => markThreadRead(tx, threadId, seq));
  // The channel is the one the database has, not the one in the address.
  if (moved) after(() => announceThreadRead(session.userId, { type: "thread", threadId, ...moved }));
  return new Response(null, { status: 204 });
}
