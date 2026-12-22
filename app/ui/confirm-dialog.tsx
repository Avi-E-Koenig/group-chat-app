"use client";

import { type ReactNode, useState } from "react";
import { Button } from "./button";
import { Dialog } from "./dialog";

type Props = {
  title: string;
  /** What is lost, and whether it can come back. */
  text: string;
  action: string;
  /** False while something is still to be filled in. `notReady` then says what. */
  ready?: boolean;
  notReady?: string;
  /** Anything falsy when it didn't work. */
  onConfirm: () => Promise<unknown>;
  onDone: () => void;
  onClose: () => void;
  children?: ReactNode;
};

/** Asks before something that can't simply be undone. */
export function ConfirmDialog({
  title,
  text,
  action,
  ready = true,
  notReady,
  onConfirm,
  onDone,
  onClose,
  children,
}: Props) {
  const [state, setState] = useState<"asking" | "not-ready" | "busy" | "failed">("asking");
  const busy = state === "busy";

  async function confirm() {
    if (busy) return;
    if (!ready) return setState("not-ready");
    setState("busy");
    if (await onConfirm()) onDone();
    else setState("failed");
  }

  return (
    <Dialog title={title} text={text} locked={busy} onClose={onClose}>
      {(close) => (
        <>
          {children}
          {(state === "failed" || (state === "not-ready" && !ready)) && (
            <p role="alert" className="pt-3 text-sm text-danger">
              {state === "failed" ? "We couldn’t confirm that. Try again." : notReady}
            </p>
          )}
          <div className="flex justify-end gap-2 pt-5">
            <Button look="secondary" aria-disabled={busy} onClick={() => !busy && close()}>
              Cancel
            </Button>
            <Button look="danger" aria-disabled={busy} onClick={confirm}>
              {busy ? "One moment…" : action}
            </Button>
          </div>
        </>
      )}
    </Dialog>
  );
}
