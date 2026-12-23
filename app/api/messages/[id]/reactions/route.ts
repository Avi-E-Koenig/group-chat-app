import { reactToMessage } from "@/lib/db/messages";
import { isEmoji } from "@/lib/domain/emoji";
import { writeMessage } from "@/lib/write-message";

/** `{ emoji, on }` is how their own reaction should be, not a switch, so asking twice is safe. */
export async function PUT(request: Request, { params }: RouteContext<"/api/messages/[id]/reactions">) {
  const { id } = await params;
  return writeMessage(request, "changed", ({ emoji, on }) =>
    typeof emoji === "string" && isEmoji(emoji) && typeof on === "boolean"
      ? (tx) => reactToMessage(tx, id, emoji, on)
      : null,
  );
}
