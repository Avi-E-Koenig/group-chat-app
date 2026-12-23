import { getSessionOf } from "@/lib/auth";
import { answer } from "@/lib/change-clubs";
import { cardImageLinks } from "@/lib/previews";

const MOST = 50;

/** `{ ids }` of cards. The `links` to their images leave out every card they can't see. */
export async function POST(request: Request) {
  const session = await getSessionOf(request.headers.get("x-viewer"));
  if (!session) return answer({ error: "Signed out" }, 401);

  const body: unknown = await request.json().catch(() => null);
  const ids = typeof body === "object" && body !== null && "ids" in body ? body.ids : null;
  if (!Array.isArray(ids) || ids.length > MOST || !ids.every((id) => typeof id === "string")) {
    return answer({ error: "Bad request" }, 400);
  }
  const result = (await cardImageLinks(session.userId, ids)) ?? { links: [] };
  return answer(result, "refusal" in result ? 409 : 200);
}
