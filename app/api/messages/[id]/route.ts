import { after } from "next/server";
import { deleteMessage, editMessage } from "@/lib/db/messages";
import { deleteWaitingFiles } from "@/lib/storage";
import { writeMessage } from "@/lib/write-message";

/** `{ body }` is the new text of their own message. */
export async function PATCH(request: Request, { params }: RouteContext<"/api/messages/[id]">) {
  const { id } = await params;
  return writeMessage(request, "changed", ({ body }) =>
    typeof body === "string" ? (tx) => editMessage(tx, id, body) : null,
  );
}

export async function DELETE(request: Request, { params }: RouteContext<"/api/messages/[id]">) {
  const { id } = await params;
  after(deleteWaitingFiles);
  return writeMessage(request, "changed", () => (tx) => deleteMessage(tx, id));
}
