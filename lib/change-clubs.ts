import { after } from "next/server";
import { getSessionOf } from "./auth";
import { withUser } from "./db";
import type { Tx } from "./db/client";
import { readMemberIds } from "./db/clubs";
import type { MeetupChange } from "./db/meetups";
import { announceClubs, announceSettings, hint, revokeWaiting } from "./realtime/server";
import { deleteWaitingFiles } from "./storage";

/** `tell` is everyone whose clubs or channels look different now. It never leaves the server. */
export type Change = { refusal: string } | { tell: string[]; [answer: string]: unknown };

/**
 * Runs one of the club, channel or profile functions for whoever is signed in, cuts off whoever lost access, and tells open tabs
 * to look again. Other sites can't get here: the `x-viewer` header needs a permission they don't get.
 *
 * `prepare` reads the request, and returns null for one that makes no sense. The work answers null when they may not,
 * or when there is no such thing: nobody can tell which.
 */
export const changeClubs = (request: Request, prepare: Prepare<Change>): Promise<Response> =>
  change(request, prepare, ({ tell, ...result }) => {
    after(() => Promise.all([revokeWaiting(), announceClubs(tell)]));
    // Only leaving or deleting something can take photos with it.
    if (request.method === "DELETE") after(deleteWaitingFiles);
    return result;
  });

/** The same for a meet-up, where everyone in the channel is told to look. */
export const changeMeetup = (request: Request, prepare: Prepare<MeetupChange>): Promise<Response> =>
  change(request, prepare, (changed) => {
    after(() => hint({ type: "meetup", ...changed }));
    return changed;
  });

/** The same for what may interrupt them, which only their own other devices hear of. */
export const changeSettings = (request: Request, prepare: Prepare<{ owner: string }>): Promise<Response> =>
  change(request, prepare, ({ owner }) => {
    after(() => announceSettings(owner));
    return {};
  });

type Prepare<Result> = (body: Record<string, unknown>, userId: string) => ((tx: Tx) => Promise<Result | null>) | null;

/** `finish` runs after the commit, and returns the answer. */
async function change<Result extends object>(
  request: Request,
  prepare: Prepare<Result>,
  finish: (result: Exclude<Result, { refusal: unknown }>) => object,
): Promise<Response> {
  const session = await getSessionOf(request.headers.get("x-viewer"));
  if (!session) return answer({ error: "Signed out" }, 401);

  const body: unknown = await request.json().catch(() => null);
  const work = prepare(typeof body === "object" && body !== null ? { ...body } : {}, session.userId);
  if (!work) return answer({ error: "Bad request" }, 400);

  const result = await withUser(session.userId, work);
  if (!result) return answer({ error: "Not found" }, 404);
  if ("refusal" in result) return answer(result, 409);
  return answer(finish(result as Exclude<Result, { refusal: unknown }>));
}

/** For changes to a club they are in afterwards: everyone in it hears of them. */
export const tellClub = async (tx: Tx, clubId: string): Promise<Change> => ({
  clubId,
  tell: await readMemberIds(tx, clubId),
});

export const answer = (body: unknown, status = 200) =>
  Response.json(body, { status, headers: { "cache-control": "no-store" } });
