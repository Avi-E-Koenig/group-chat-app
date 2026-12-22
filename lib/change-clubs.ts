import { after } from "next/server";
import { getSessionOf } from "./auth";
import { withUser } from "./db";
import type { Tx } from "./db/client";
import { announceClubs } from "./realtime/server";

/**
 * Runs one of the club functions for whoever is signed in, then tells their open tabs to look again. Other sites can't
 * get here: the `x-viewer` header needs a permission they don't get.
 *
 * `prepare` reads the request, and returns null for one that makes no sense. The work answers null or false when they
 * may not, or when there is no such thing: nobody can tell which.
 */
export async function changeClubs(
  request: Request,
  prepare: (body: Record<string, unknown>) => ((tx: Tx) => Promise<object | boolean | null>) | null,
): Promise<Response> {
  const session = await getSessionOf(request.headers.get("x-viewer"));
  if (!session) return answer({ error: "Signed out" }, 401);

  const body: unknown = await request.json().catch(() => null);
  const work = prepare(typeof body === "object" && body !== null ? { ...body } : {});
  if (!work) return answer({ error: "Bad request" }, 400);

  const result = await withUser(session.userId, work);
  if (!result) return answer({ error: "No such club or invite" }, 404);
  if (typeof result === "object" && "refusal" in result) return answer(result, 409);
  after(() => announceClubs(session.userId));
  return answer(typeof result === "object" ? result : {});
}

export const answer = (body: unknown, status = 200) =>
  Response.json(body, { status, headers: { "cache-control": "no-store" } });
