import "server-only";
import { dbWithoutUser } from "@/lib/db";
import type { Hint, ReadNotice, ThreadReadNotice } from "../contracts/hint.ts";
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

/** After the commit. A lost hint is only a delay (the next look finds the message), so it never fails a send. False when it is lost. */
export async function hint(hint: Hint): Promise<boolean> {
  try {
    await getAbly().publishHint(hint);
    return true;
  } catch (error) {
    console.error("Hint not published", error);
    return false;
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

export async function announceThreadRead(userId: string, notice: ThreadReadNotice): Promise<void> {
  try {
    await getAbly().publishThreadRead(userId, notice);
  } catch (error) {
    console.error("Thread notice not published", error);
  }
}

export async function announceSettings(userId: string): Promise<void> {
  try {
    await getAbly().publishSettings(userId, { type: "settings" });
  } catch (error) {
    console.error("Settings notice not published", error);
  }
}

/** Tells everyone's open tabs to look at their clubs again. */
export async function announceClubs(userIds: string[]): Promise<void> {
  try {
    await getAbly().publishClubs(userIds);
  } catch (error) {
    console.error("Clubs notice not published", error);
  }
}
