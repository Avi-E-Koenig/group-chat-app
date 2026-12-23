import { getSessionOf } from "@/lib/auth";
import { withUser } from "@/lib/db";
import { NotAMember, readThread, SNAPSHOT } from "@/lib/db/messages";

/** A message of the channel and the replies to it. */
export async function GET(request: Request, { params }: RouteContext<"/api/channels/[id]/threads/[threadId]">) {
  const session = await getSessionOf(request.headers.get("x-viewer"));
  if (!session) return answer({ error: "Signed out" }, 401);

  const { id, threadId } = await params;
  try {
    return answer(await withUser(session.userId, (tx) => readThread(tx, id, threadId), SNAPSHOT));
  } catch (error) {
    // The same whatever the reason, so nobody can probe.
    if (error instanceof NotAMember) return answer({ error: "No such thread" }, 404);
    throw error;
  }
}

const answer = (body: unknown, status = 200) =>
  Response.json(body, { status, headers: { "cache-control": "no-store" } });
