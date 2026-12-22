import { after } from "next/server";
import { getSessionOf } from "./auth";
import { withUser } from "./db";
import type { Tx } from "./db/client";
import { readMemberIds } from "./db/clubs";
import { announceClubs, revokeWaiting } from "./realtime/server";

/** `tell` is everyone whose clubs or channels look different now. It never leaves the server. */
export type Change = { refusal: string } | { tell: string[]; [answer: string]: unknown };

/**
 * Runs one of the club, channel or profile functions for whoever is signed in, cuts off whoever lost access, and tells open tabs
 * to look again. Other sites can't get here: the `x-viewer` header needs a permission they don't get.
 *
 * `prepare` reads the request, and returns null for one that makes no sense. The work answers null when they may not,
 * or when there is no such thing: nobody can tell which.
 */
export async function changeClubs(
  request: Request,
  prepare: (body: Record<string, unknown>) => ((tx: Tx) => Promise<Change | null>) | null,
): Promise<Response> {
  const session = await getSessionOf(request.headers.get("x-viewer"));
  if (!session) return answer({ error: "Signed out" }, 401);

  const body: unknown = await request.json().catch(() => null);
  const work = prepare(typeof body === "object" && body !== null ? { ...body } : {});
  if (!work) return answer({ error: "Bad request" }, 400);

  const change = await withUser(session.userId, work);
  if (!change) return answer({ error: "Not found" }, 404);
  if (!("tell" in change)) return answer(change, 409);
  const { tell, ...result } = change;
  after(() => Promise.all([revokeWaiting(), announceClubs(tell)]));
  return answer(result);
}

/** For changes to a club they are in afterwards: everyone in it hears of them. */
export const tellClub = async (tx: Tx, clubId: string): Promise<Change> => ({
  clubId,
  tell: await readMemberIds(tx, clubId),
});

export const answer = (body: unknown, status = 200) =>
  Response.json(body, { status, headers: { "cache-control": "no-store" } });
