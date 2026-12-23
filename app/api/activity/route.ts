import { getSessionOf } from "@/lib/auth";
import { withUser } from "@/lib/db";
import { readActivity } from "@/lib/db/activity";
import { SNAPSHOT } from "@/lib/db/messages";
import type { ActivityFrom } from "@/lib/domain/activity";

/** What was about them, the newest first, or with `before` and `id` the page after that one. */
export async function GET(request: Request) {
  const session = await getSessionOf(request.headers.get("x-viewer"));
  if (!session) return answer({ error: "Signed out" }, 401);

  const { searchParams } = new URL(request.url);
  const from = readFrom(searchParams.get("before"), searchParams.get("id"));
  if (from === undefined) return answer({ error: "Bad place to start" }, 400);
  return answer(await withUser(session.userId, (tx) => readActivity(tx, from), SNAPSHOT));
}

/** Undefined when it makes no sense. */
function readFrom(before: string | null, id: string | null): ActivityFrom | null | undefined {
  if (before === null && id === null) return null;
  const time = Date.parse(before ?? "");
  return Number.isNaN(time) || id === null || id.includes("\0")
    ? undefined
    : { createdAt: new Date(time).toISOString(), id };
}

const answer = (body: unknown, status = 200) =>
  Response.json(body, { status, headers: { "cache-control": "no-store" } });
