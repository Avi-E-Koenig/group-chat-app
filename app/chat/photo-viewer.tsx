"use client";

import { ChevronLeft, ChevronRight, X } from "lucide-react";
import { useEffect, useState } from "react";
import { PHOTO_REFUSALS, type SentPhoto } from "@/lib/domain/photo";
import { usePhotoPlace, usePhotoViews } from "./use-photos";

type Props = {
  photos: SentPhoto[];
  alts: string[];
  index: number;
  onIndex: (index: number) => void;
  /** Whose they are and when they were posted. */
  caption: string;
  onClose: () => void;
};

/** The photos of one message, one at a time and as large as the screen allows. */
export function PhotoViewer({ photos, alts, index, onIndex, caption, onClose }: Props) {
  const store = usePhotoPlace().photos;
  const [dialog, setDialog] = useState<HTMLDialogElement | null>(null);
  const { id, type } = photos[index]!;
  const full = usePhotoViews([id], "full", true)[0]!;
  // Usually here already, and shown until the large one is, or instead of it.
  const preview = usePhotoViews([id], "preview", false)[0]!;
  const shown = full.status === "ready" ? full : preview.status === "ready" ? preview : null;
  const hasMore = photos.length > 1;
  const place = `Photo ${index + 1} of ${photos.length}`;

  useEffect(() => {
    dialog?.showModal();
    return () => dialog?.close();
  }, [dialog]);

  /** The dialog first: until then nothing outside it can take the focus. */
  function close() {
    dialog?.close();
    onClose();
  }
  const go = (step: number) => onIndex((index + step + photos.length) % photos.length);

  return (
    <dialog
      ref={setDialog}
      aria-label={hasMore ? "Photos" : "Photo"}
      onCancel={(event) => {
        event.preventDefault();
        close();
      }}
      onKeyDown={({ key, altKey, ctrlKey, metaKey }) => {
        const step = { ArrowLeft: -1, ArrowRight: 1 }[key];
        // With another key it is the browser's, to go back for example.
        if (step && hasMore && !altKey && !ctrlKey && !metaKey) go(step);
      }}
      className="m-0 h-dvh max-h-none w-full max-w-none bg-shell text-shell-text [--focus-color:var(--accent)] backdrop:bg-shell"
    >
      <div className="flex h-full flex-col">
        <header className="flex min-h-14 shrink-0 items-center gap-3 pr-2 pl-4 tablet:pl-6">
          <p className="min-w-0 flex-1 truncate text-sm">{caption}</p>
          {hasMore && (
            <p aria-hidden className="text-sm text-shell-muted">
              {index + 1} of {photos.length}
            </p>
          )}
          <button type="button" aria-label="Close" title="Close" onClick={close} className={BUTTON}>
            <X aria-hidden size={20} strokeWidth={1.75} />
          </button>
        </header>
        <div className="relative min-h-0 flex-1 px-2 tablet:px-16">
          {shown && (
            // eslint-disable-next-line @next/next/no-img-element -- from this tab's memory
            <img
              key={id}
              src={shown.url}
              alt={alts[index]}
              onError={() => store.markBroken(id, full.status === "ready" ? "full" : "preview")}
              className="size-full object-contain"
            />
          )}
          {full.status !== "ready" && (
            <div
              className={`absolute inset-x-0 flex flex-col items-center gap-1 px-4 text-center text-sm ${shown ? "bottom-3" : "top-1/2 -translate-y-1/2"}`}
            >
              <p role="status" className={shown ? "rounded-full bg-shell px-3 py-1.5" : ""}>
                {full.status === "loading"
                  ? type === "image/gif"
                    ? "Loading the GIF…"
                    : "Loading the photo…"
                  : full.status === "refused"
                    ? PHOTO_REFUSALS[full.refusal]
                    : full.status === "off"
                      ? "Photos are switched off right now."
                      : "The photo didn’t load."}
              </p>
              {full.status === "failed" && (
                <button
                  type="button"
                  onClick={() => store.retry(id, "full")}
                  className="focus-ring min-h-11 rounded-xs text-sm-strong underline underline-offset-4"
                >
                  Try again
                </button>
              )}
            </div>
          )}
          {hasMore && (
            <>
              <button
                type="button"
                aria-label="Previous photo"
                title="Previous photo"
                onClick={() => go(-1)}
                className={`${BUTTON} ${SIDE} left-2`}
              >
                <ChevronLeft aria-hidden size={24} strokeWidth={1.75} />
              </button>
              <button
                type="button"
                aria-label="Next photo"
                title="Next photo"
                onClick={() => go(1)}
                className={`${BUTTON} ${SIDE} right-2`}
              >
                <ChevronRight aria-hidden size={24} strokeWidth={1.75} />
              </button>
            </>
          )}
        </div>
        <p
          tabIndex={-1}
          className="max-h-32 min-h-14 shrink-0 overflow-y-auto px-4 py-4 text-center text-base break-words tablet:px-6"
        >
          {/* A picture says the same to a screen reader. */}
          <span aria-hidden={shown !== null}>{shown ? photos[index]!.description : alts[index]}</span>
        </p>
        <p role="status" className="sr-only">
          {hasMore ? `${place}: ${alts[index]}` : ""}
        </p>
      </div>
    </dialog>
  );
}

const BUTTON = "focus-ring grid size-11 shrink-0 place-items-center rounded-md hover:bg-shell-line";
/** On phones there is no room beside the photo. */
const SIDE = "absolute bottom-2 bg-shell tablet:top-1/2 tablet:bottom-auto tablet:-translate-y-1/2";
