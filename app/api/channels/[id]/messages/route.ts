import { getSessionOf } from "@/lib/auth";
import { withUser } from "@/lib/db";
import { NotAMember, readPage, SNAPSHOT } from "@/lib/db/messages";

/** `?after=<seq>` is what came after it; without it, the newest page. */
export async function GET(request: Request, { params }: RouteContext<"/api/channels/[id]/messages">) {
  const session = await getSessionOf(request.headers.get("x-viewer"));
  if (!session) return answer({ error: "Signed out" }, 401);

  const after = new URL(request.url).searchParams.get("after");
  if (after !== null && !/^\d{1,9}$/.test(after)) return answer({ error: "Bad position" }, 400);

  const { id } = await params;
  try {
    return answer(
      await withUser(session.userId, (tx) => readPage(tx, id, after === null ? null : Number(after)), SNAPSHOT),
    );
  } catch (error) {
    // The same for a channel that doesn't exist, so nobody can probe for private ones.
    if (error instanceof NotAMember) return answer({ error: "No such channel" }, 404);
    throw error;
  }
}

const answer = (body: unknown, status = 200) =>
  Response.json(body, { status, headers: { "cache-control": "no-store" } });
