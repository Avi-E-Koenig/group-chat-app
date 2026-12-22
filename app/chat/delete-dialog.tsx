"use client";

import { useEffect, useId, useRef, useState } from "react";

type Props = {
  /** False when it didn't work. */
  onDelete: () => Promise<boolean>;
  onClose: () => void;
};

/** The browser's own dialog: it keeps the focus inside, and Escape closes it. */
export function DeleteDialog({ onDelete, onClose }: Props) {
  const dialog = useRef<HTMLDialogElement>(null);
  const [state, setState] = useState<"asking" | "deleting" | "failed">("asking");
  const id = useId();

  useEffect(() => {
    const element = dialog.current!;
    element.showModal();
    return () => element.close();
  }, []);

  function leave() {
    // Too late to keep it.
    if (state === "deleting") return;
    close();
  }

  /** The dialog first: until then nothing outside it can take the focus. */
  function close() {
    dialog.current?.close();
    onClose();
  }

  async function confirm() {
    if (state === "deleting") return;
    setState("deleting");
    if (await onDelete()) close();
    else setState("failed");
  }

  return (
    <dialog
      ref={dialog}
      aria-labelledby={`${id}-title`}
      aria-describedby={`${id}-text`}
      onCancel={(event) => {
        event.preventDefault();
        leave();
      }}
      className="m-auto w-[min(24rem,calc(100vw-2rem))] rounded-lg bg-ground p-5 text-ink shadow-lg ring-1 ring-rule backdrop:bg-shell/40"
    >
      <h2 id={`${id}-title`} className="text-lg font-semibold">
        Delete this message?
      </h2>
      <p id={`${id}-text`} className="pt-1.5 text-base text-ink-2">
        Its text is erased for everyone. “Message deleted” stays in its place.
      </p>
      {state === "failed" && (
        <p role="alert" className="pt-3 text-sm text-danger">
          It wasn’t deleted. Check your connection and try again.
        </p>
      )}
      <div className="flex justify-end gap-2 pt-5">
        <button
          type="button"
          aria-disabled={state === "deleting"}
          onClick={leave}
          className={`${BUTTON} border-rule-control`}
        >
          Keep it
        </button>
        <button
          type="button"
          aria-disabled={state === "deleting"}
          onClick={confirm}
          className={`${BUTTON} border-danger text-danger`}
        >
          {state === "deleting" ? "Deleting…" : "Delete"}
        </button>
      </div>
    </dialog>
  );
}

const BUTTON = "focus-ring min-h-11 rounded-sm border bg-ground px-3.5 text-sm-strong hover:bg-card tablet:min-h-9";
