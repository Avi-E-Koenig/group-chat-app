"use client";

import { type ReactNode, useEffect, useId, useState } from "react";

type Props = {
  title: string;
  /** Read out along with the title. */
  text?: ReactNode;
  /** It can't be closed right now. */
  locked?: boolean;
  onClose: () => void;
  /** `close` works even while locked. */
  children: (close: () => void) => ReactNode;
};

/** The browser's own dialog: it keeps the focus inside, Escape closes it, and the focus goes back where it was. */
export function Dialog({ title, text, locked = false, onClose, children }: Props) {
  const [dialog, setDialog] = useState<HTMLDialogElement | null>(null);
  const id = useId();

  useEffect(() => {
    dialog?.showModal();
    return () => dialog?.close();
  }, [dialog]);

  /** The dialog first: until then nothing outside it can take the focus. */
  function close() {
    dialog?.close();
    onClose();
  }

  return (
    <dialog
      ref={setDialog}
      aria-labelledby={`${id}-title`}
      aria-describedby={text ? `${id}-text` : undefined}
      onCancel={(event) => {
        event.preventDefault();
        if (!locked) close();
      }}
      className="m-auto w-[min(26rem,calc(100vw-2rem))] rounded-lg bg-ground p-5 text-ink shadow-lg ring-1 ring-rule [--focus-color:var(--club-ink)] backdrop:bg-shell/40"
    >
      <h2 id={`${id}-title`} className="text-lg font-semibold">
        {title}
      </h2>
      {text && (
        <p id={`${id}-text`} className="pt-1.5 text-base text-ink-2">
          {text}
        </p>
      )}
      {children(close)}
    </dialog>
  );
}
