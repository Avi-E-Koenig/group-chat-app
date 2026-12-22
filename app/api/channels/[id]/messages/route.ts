import { getSessionOf } from "@/lib/auth";
import { withUser } from "@/lib/db";
import { NotAMember, readOlder, readPage, sendMessage, SNAPSHOT } from "@/lib/db/messages";
import { writeMessage } from "@/lib/write-message";

const UUID = /^[\da-f]{8}(-[\da-f]{4}){3}-[\da-f]{12}$/i;

/**
 * `?after=<seq>` is what came after it, `?before=<seq>` the page leading up to it (back to
 * `&from=<seq>` if given), and neither is the first page.
 */
export async function GET(request: Request, { params }: RouteContext<"/api/channels/[id]/messages">) {
  const session = await getSessionOf(request.headers.get("x-viewer"));
  if (!session) return answer({ error: "Signed out" }, 401);

  const query = new URL(request.url).searchParams;
  const [after, before, from] = [query.get("after"), query.get("before"), query.get("from")];
  if ([after, before, from].some((seq) => seq !== null && !/^\d{1,9}$/.test(seq))) {
    return answer({ error: "Bad position" }, 400);
  }

  const { id } = await params;
  try {
    const page = await withUser(
      session.userId,
      (tx): Promise<object> =>
        before === null
          ? readPage(tx, id, after === null ? null : Number(after))
          : readOlder(tx, id, Number(before), from === null ? null : Number(from)),
      SNAPSHOT,
    );
    return answer(page);
  } catch (error) {
    // The same for a channel that doesn't exist, so nobody can probe for private ones.
    if (error instanceof NotAMember) return answer({ error: "No such channel" }, 404);
    throw error;
  }
}

/** `{ clientMsgId, body }`. Sending the same `clientMsgId` again stores nothing new and gives the same answer. */
export async function POST(request: Request, { params }: RouteContext<"/api/channels/[id]/messages">) {
  const { id } = await params;
  return writeMessage(request, "message", ({ clientMsgId, body }) =>
    typeof clientMsgId === "string" && UUID.test(clientMsgId) && typeof body === "string"
      ? (tx) => sendMessage(tx, { conversationId: id, clientMsgId, body })
      : null,
  );
}

const answer = (body: unknown, status = 200) =>
  Response.json(body, { status, headers: { "cache-control": "no-store" } });
