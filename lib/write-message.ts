import { after } from "next/server";
import { getSessionOf } from "./auth";
import { withUser } from "./db";
import type { Tx } from "./db/client";
import { NotAMember, type Written } from "./db/messages";
import { previewLink } from "./previews";
import type { MessageHint } from "./realtime/contracts/hint";
import { hint } from "./realtime/server";

/**
 * Runs one of the writing functions for whoever is signed in, then tells everyone in the channel to look. Other sites
 * can't get here: the `x-viewer` header needs a permission they don't get.
 *
 * `prepare` reads the request, and returns null for one that makes no sense.
 */
export async function writeMessage(
  request: Request,
  type: MessageHint["type"],
  prepare: (body: Record<string, unknown>) => ((tx: Tx) => Promise<Written>) | null,
): Promise<Response> {
  const session = await getSessionOf(request.headers.get("x-viewer"));
  if (!session) return answer({ error: "Signed out" }, 401);

  const body: unknown = await request.json().catch(() => null);
  const work = prepare(typeof body === "object" && body !== null ? { ...body } : {});
  if (!work) return answer({ error: "Bad message" }, 400);
  try {
    // The channel comes from the stored message, never from the request.
    const { channelId, ...row } = await withUser(session.userId, work);
    after(() => hint({ type, channelId, id: row.id, seq: row.seq }));
    // Only for what was just written (a reaction is a PUT), unless the card is still the right one.
    if (["POST", "PATCH"].includes(request.method) && !row.preview) after(() => addPreview(session.userId, row));
    return answer(row);
  } catch (error) {
    // The same whether it exists or not, so nobody can probe.
    if (error instanceof NotAMember) return answer({ error: "No such channel or message" }, 404);
    if (error instanceof RangeError) return answer({ error: error.message }, 400);
    throw error;
  }
}

/** The message is there already, and its card follows as a change. */
export async function addPreview(userId: string, message: Pick<Written, "id" | "body">): Promise<void> {
  const changed = await previewLink(userId, message);
  if (changed) await hint({ type: "changed", ...changed });
}

const answer = (body: unknown, status = 200) =>
  Response.json(body, { status, headers: { "cache-control": "no-store" } });
