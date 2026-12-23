import { after } from "next/server";
import { changeClubs } from "@/lib/change-clubs";
import { NotAMember, sendDirect } from "@/lib/db/messages";
import { MAX_BODY } from "@/lib/domain/chat";
import { UUID } from "@/lib/domain/ids";
import { hint } from "@/lib/realtime/server";
import { addPreview } from "@/lib/previews";

/**
 * `{ personId, clientMsgId, body }`: a message to someone in the club, which starts their conversation if there is
 * none. Sending the same `clientMsgId` again stores nothing new and gives the same answer.
 */
export async function POST(request: Request, { params }: RouteContext<"/api/clubs/[id]/messages">) {
  const { id: clubId } = await params;
  return changeClubs(request, ({ personId, clientMsgId, body }, userId) => {
    if (typeof personId !== "string" || typeof clientMsgId !== "string" || !UUID.test(clientMsgId)) return null;
    if (typeof body !== "string" || !body.trim() || body.trim().length > MAX_BODY) return null;
    return async (tx) => {
      const sent = await sendDirect(tx, { clubId, personId, clientMsgId, body }).catch((error: unknown) => {
        // The same for someone who isn't in the club and someone who doesn't exist.
        if (error instanceof NotAMember) return null;
        throw error;
      });
      if (!sent || "refusal" in sent) return sent;
      const { channelId, id, seq, tell, body: stored } = sent;
      after(() => hint({ type: "message", channelId, id, seq }));
      after(() => addPreview(userId, { id, body: stored }));
      return { channelId, tell };
    };
  });
}
