import { getSessionOf } from "@/lib/auth";
import { withUser } from "@/lib/db";
import { SNAPSHOT } from "@/lib/db/messages";
import { searchMessages } from "@/lib/db/search";
import { MAX_SEARCH, type SearchFrom, searchWords } from "@/lib/domain/search";

/**
 * `{ text, from }`: the newest messages with all the words of `text`, or the next page of them after `from`. It is a POST
 * because the log keeps addresses, and what someone looks for is nobody else's business.
 */
export async function POST(request: Request, { params }: RouteContext<"/api/clubs/[id]/search">) {
  const session = await getSessionOf(request.headers.get("x-viewer"));
  if (!session) return answer({ error: "Signed out" }, 401);

  const { id: clubId } = await params;
  const body: unknown = await request.json().catch(() => null);
  const { text, from = null } = { ...(typeof body === "object" ? body : null) } as { text?: unknown; from?: unknown };
  const after = readFrom(from);
  if (typeof text !== "string" || text.length > MAX_SEARCH || after === undefined) {
    return answer({ error: "Bad search" }, 400);
  }
  const { userId } = session;
  const search = { clubId, words: searchWords(text), from: after };
  return answer(await withUser(userId, (tx) => searchMessages(tx, userId, search), SNAPSHOT));
}

/** Undefined when it makes no sense. */
function readFrom(from: unknown): SearchFrom | null | undefined {
  if (from === null) return null;
  if (typeof from !== "object" || !("createdAt" in from) || !("id" in from)) return undefined;
  const { createdAt, id } = from;
  if (typeof createdAt !== "string" || typeof id !== "string" || id.includes("\0")) return undefined;
  const time = Date.parse(createdAt);
  return Number.isNaN(time) ? undefined : { createdAt: new Date(time).toISOString(), id };
}

const answer = (body: unknown, status = 200) =>
  Response.json(body, { status, headers: { "cache-control": "no-store" } });
