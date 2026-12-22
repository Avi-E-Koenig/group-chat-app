import { getSessionOf } from "@/lib/auth";
import { withUser } from "@/lib/db";
import { readUnread } from "@/lib/db/messages";

/** Where they stand in every channel they are in. */
export async function GET(request: Request) {
  const session = await getSessionOf(request.headers.get("x-viewer"));
  if (!session) return answer({ error: "Signed out" }, 401);
  return answer(await withUser(session.userId, (tx) => readUnread(tx)));
}

const answer = (body: unknown, status = 200) =>
  Response.json(body, { status, headers: { "cache-control": "no-store" } });
