import "server-only";
import { dbWithoutUser } from "@/lib/db";
import type { Hint, ReadNotice } from "../contracts/hint.ts";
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

/** Never throws: the jobs stay in the outbox, and the next run tries again. */
export async function revokeWaiting(): Promise<{ done: number; failed: number }> {
  try {
    return await runRevocations(dbWithoutUser(), getAbly().revoke);
  } catch (error) {
    console.error("Revocations not run", error);
    return { done: 0, failed: 1 };
  }
}

/** After the commit. A lost hint is only a delay (the next look finds the message), so it never fails a send. */
export async function hint(hint: Hint): Promise<void> {
  try {
    await getAbly().publishHint(hint);
  } catch (error) {
    console.error("Hint not published", error);
  }
}

/** The same for their other devices: without it, a count clears at their next look. */
export async function announceRead(userId: string, notice: ReadNotice): Promise<void> {
  try {
    await getAbly().publishRead(userId, notice);
  } catch (error) {
    console.error("Read notice not published", error);
  }
}

/** Tells their open tabs to look at their clubs again, and to ask for a token that covers them. */
export async function announceClubs(userId: string): Promise<void> {
  try {
    await getAbly().publishClubs(userId);
  } catch (error) {
    console.error("Clubs notice not published", error);
  }
}
