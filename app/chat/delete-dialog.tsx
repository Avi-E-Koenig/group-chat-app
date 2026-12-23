"use client";

import { useState } from "react";
import { Dialog } from "@/app/ui/dialog";

type Props = {
  hasPhotos: boolean;
  /** False when it didn't work. */
  onDelete: () => Promise<boolean>;
  onClose: () => void;
};

export function DeleteDialog({ hasPhotos, onDelete, onClose }: Props) {
  const [state, setState] = useState<"asking" | "deleting" | "failed">("asking");
  // Too late to keep it.
  const deleting = state === "deleting";

  async function confirm(close: () => void) {
    if (deleting) return;
    setState("deleting");
    if (await onDelete()) close();
    else setState("failed");
  }

  return (
    <Dialog
      title="Delete this message?"
      text={`${hasPhotos ? "It is erased for everyone, with its photos." : "Its text is erased for everyone."} “Message deleted” stays in its place.`}
      locked={deleting}
      onClose={onClose}
    >
      {(close) => (
        <>
          {state === "failed" && (
            <p role="alert" className="pt-3 text-sm text-danger">
              It wasn’t deleted. Check your connection and try again.
            </p>
          )}
          <div className="flex justify-end gap-2 pt-5">
            <button
              type="button"
              aria-disabled={deleting}
              onClick={() => !deleting && close()}
              className={`${BUTTON} border-rule-control`}
            >
              Keep it
            </button>
            <button
              type="button"
              aria-disabled={deleting}
              onClick={() => confirm(close)}
              className={`${BUTTON} border-danger text-danger`}
            >
              {deleting ? "Deleting…" : "Delete"}
            </button>
          </div>
        </>
      )}
    </Dialog>
  );
}

const BUTTON = "focus-ring min-h-11 rounded-sm border bg-ground px-3.5 text-sm-strong hover:bg-card tablet:min-h-9";
