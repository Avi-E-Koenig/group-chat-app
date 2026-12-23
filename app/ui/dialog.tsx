"use client";

import { type ReactNode, useEffect, useId, useState } from "react";

type Props = {
  title: string;
  /** Read out along with the title. */
  text?: ReactNode;
  /** It can't be closed right now. */
  locked?: boolean;
  /** From the bottom of the screen, for actions after a touch. A press beside it closes it. */
  isSheet?: boolean;
  onClose: () => void;
  /** `close` works even while locked. */
  children: (close: () => void) => ReactNode;
};

/** The browser's own dialog: it keeps the focus inside, Escape closes it, and the focus goes back where it was. */
export function Dialog({ title, text, locked = false, isSheet = false, onClose, children }: Props) {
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
      onClick={({ target, clientX, clientY }) => {
        if (!isSheet || locked || target !== dialog) return;
        // Its own padding is the dialog too.
        const { top, right, bottom, left } = dialog.getBoundingClientRect();
        if (clientX < left || clientX > right || clientY < top || clientY > bottom) close();
      }}
      className={`bg-ground text-ink [--focus-color:var(--club-ink)] backdrop:bg-shell/40 ${
        isSheet
          ? "mx-auto mt-auto mb-0 w-full max-w-lg rounded-t-xl px-4 pt-3 pb-[max(1rem,env(safe-area-inset-bottom))] shadow-sheet"
          : "m-auto w-[min(26rem,calc(100vw-2rem))] rounded-lg p-5 shadow-lg ring-1 ring-rule"
      }`}
    >
      {isSheet && <span aria-hidden className="mx-auto mb-3 block h-1 w-9 rounded-full bg-rule-strong" />}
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
