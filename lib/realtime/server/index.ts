import "server-only";
import { dbWithoutUser } from "@/lib/db";
import type { Hint } from "../contracts/hint.ts";
import { createAbly } from "./ably.ts";
import { runRevocations } from "./revocations.ts";
import { issueToken } from "./token.ts";

let ably: ReturnType<typeof createAbly> | undefined;

function getAbly() {
  if (!ably) {
    if (!process.env.ABLY_API_KEY) throw new Error("Set ABLY_API_KEY");
    ably = createAbly(process.env.ABLY_API_KEY);
  }
  return ably;
}

export const issueLiveToken = (session: { id: string; userId: string }) =>
  issueToken(dbWithoutUser(), session, getAbly().mint);

export const revokeWaiting = () => runRevocations(dbWithoutUser(), getAbly().revoke);

/** After the commit. A lost hint is only a delay (the next look finds the message), so it never fails a send. */
export async function hint(hint: Hint): Promise<void> {
  try {
    await getAbly().publishHint(hint);
  } catch (error) {
    console.error("Hint not published", error);
  }
}
