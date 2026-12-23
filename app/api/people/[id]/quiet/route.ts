import { getSessionOf } from "@/lib/auth";
import { answer } from "@/lib/change-clubs";
import { withUser } from "@/lib/db";
import { readQuietUntil } from "@/lib/db/notify";

/** `{ until }`, which is null for anyone who isn't quiet now and for a stranger alike. */
export async function GET(request: Request, { params }: RouteContext<"/api/people/[id]/quiet">) {
  const session = await getSessionOf(request.headers.get("x-viewer"));
  if (!session) return answer({ error: "Signed out" }, 401);
  const { id } = await params;
  return answer({ until: await withUser(session.userId, (tx) => readQuietUntil(tx, id)) });
}
