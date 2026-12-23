import { getSessionOf } from "./auth";
import { answer } from "./change-clubs";
import type { PhotoRefusal } from "./domain/photo";
import { photosOf } from "./storage";

type Photos = NonNullable<ReturnType<typeof photosOf>>;

/**
 * Runs one step of adding or showing photos for whoever is signed in. Other sites can't get here: the `x-viewer` header
 * needs a permission they don't get.
 *
 * `prepare` reads the request, and returns null for one that makes no sense. The work answers null when they may not, or
 * when there is no such thing: nobody can tell which, nor whether photos are switched off.
 */
export async function withPhotos(
  request: Request,
  prepare: (body: Record<string, unknown>) => ((photos: Photos) => Promise<object | null>) | null,
): Promise<Response> {
  const session = await getSessionOf(request.headers.get("x-viewer"));
  if (!session) return answer({ error: "Signed out" }, 401);

  const body: unknown = await request.json().catch(() => null);
  const work = prepare(typeof body === "object" && body !== null ? { ...body } : {});
  if (!work) return answer({ error: "Bad request" }, 400);

  const photos = photosOf(session.userId);
  const result: object | { refusal: PhotoRefusal } | null = photos && (await work(photos));
  if (!result) return answer({ error: "Not found" }, 404);
  return answer(result, "refusal" in result ? 409 : 200);
}
