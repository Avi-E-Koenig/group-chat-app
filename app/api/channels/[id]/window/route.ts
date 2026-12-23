import { getSessionOf } from "@/lib/auth";
import { withUser } from "@/lib/db";
import { NotAMember, SNAPSHOT } from "@/lib/db/messages";
import { readWindow } from "@/lib/db/search";
import type { WindowAt } from "@/lib/domain/window";

/**
 * Part of a channel, or of the thread `?thread=<id>`: `around=<id>` is a message with those on both sides, `before=<seq>`
 * the page leading up to it, and `after=<seq>` what came next (no further than `&upTo=<seq>` if given).
 */
export async function GET(request: Request, { params }: RouteContext<"/api/channels/[id]/window">) {
  const session = await getSessionOf(request.headers.get("x-viewer"));
  if (!session) return answer({ error: "Signed out" }, 401);

  const query = new URL(request.url).searchParams;
  const at = readPlace(query);
  if (!at) return answer({ error: "Bad position" }, 400);

  const { id } = await params;
  try {
    return answer(await withUser(session.userId, (tx) => readWindow(tx, id, query.get("thread"), at), SNAPSHOT));
  } catch (error) {
    // The same whatever the reason, so nobody can probe.
    if (error instanceof NotAMember) return answer({ error: "No such message" }, 404);
    throw error;
  }
}

function readPlace(query: URLSearchParams): WindowAt | null {
  const [around, before, after, upTo] = ["around", "before", "after", "upTo"].map((name) => query.get(name));
  if (around) return { around };
  if ([before, after, upTo].some((seq) => seq != null && !/^\d{1,9}$/.test(seq))) return null;
  if (before) return { before: Number(before) };
  return after ? { after: Number(after), ...(upTo && { upTo: Number(upTo) }) } : null;
}

const answer = (body: unknown, status = 200) =>
  Response.json(body, { status, headers: { "cache-control": "no-store" } });
