"use server";

import { after } from "next/server";
import { getSessionOf } from "@/lib/auth";
import { withUser } from "@/lib/db";
import { deleteMessage, editMessage, NotAMember, sendMessage, type Written } from "@/lib/db/messages";
import type { Tx } from "@/lib/db/client";
import type { Hint } from "@/lib/realtime/contracts/hint";
import { hint } from "@/lib/realtime/server";
import type { SendResult } from "@/lib/source/member/backend";

const UUID = /^[\da-f]{8}(-[\da-f]{4}){3}-[\da-f]{12}$/i;

/** Anyone can call this with anything, whatever the types say. */
export async function send(
  viewerId: string,
  message: { channelId: string; clientMsgId: string; body: string },
): Promise<SendResult> {
  const session = await getSessionOf(viewerId);
  if (!session) return { status: "signed-out" };

  const { channelId, clientMsgId, body } = message ?? {};
  if (typeof channelId !== "string" || typeof body !== "string") return { status: "refused" };
  if (typeof clientMsgId !== "string" || !UUID.test(clientMsgId)) return { status: "refused" };
  return write(session.userId, "message", (tx) => sendMessage(tx, { conversationId: channelId, clientMsgId, body }));
}

export async function edit(
  viewerId: string,
  message: { channelId: string; id: string; body: string },
): Promise<SendResult> {
  const session = await getSessionOf(viewerId);
  if (!session) return { status: "signed-out" };

  const { id, body } = message ?? {};
  if (typeof id !== "string" || typeof body !== "string") return { status: "refused" };
  return write(session.userId, "changed", (tx) => editMessage(tx, id, body));
}

export async function remove(viewerId: string, message: { channelId: string; id: string }): Promise<SendResult> {
  const session = await getSessionOf(viewerId);
  if (!session) return { status: "signed-out" };

  const { id } = message ?? {};
  if (typeof id !== "string") return { status: "refused" };
  return write(session.userId, "changed", (tx) => deleteMessage(tx, id));
}

/** Writes, then tells everyone in the channel to look. The channel comes from the message, never from the request. */
async function write(userId: string, type: Hint["type"], work: (tx: Tx) => Promise<Written>): Promise<SendResult> {
  try {
    const { channelId, ...row } = await withUser(userId, work);
    after(() => hint({ type, channelId, id: row.id, seq: row.seq }));
    return { status: "sent", row };
  } catch (error) {
    if (error instanceof NotAMember || error instanceof RangeError) return { status: "refused" };
    throw error;
  }
}
