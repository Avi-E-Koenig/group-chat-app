import { ImageOff } from "lucide-react";
import { useRef } from "react";
import { PHOTO_REFUSALS, type SentPhoto } from "@/lib/domain/photo";
import type { ViewMessage } from "@/lib/source/chat-source";
import type { PhotoView } from "@/lib/source/photos";
import { LINK_BUTTON } from "./composer";
import { useNear, usePhotoPlace, usePhotoViews, useUploadProgress } from "./use-photos";

type Props = {
  message: ViewMessage;
  photos: SentPhoto[];
  /** What each photo is called where it can't be seen. */
  alts: string[];
  /** As for the reactions: only the chosen message's can be reached with Tab. */
  isStop: boolean;
  onOpen: (index: number) => void;
};

/** A panorama or a long screenshot would be a thin line, or a whole screen. */
const shapeOf = ({ width, height }: SentPhoto) => Math.min(3, Math.max(0.4, width / height));
const MAX_HEIGHT_REM = 24;

export const altOf = ({ description }: SentPhoto, author: string, place: string | undefined) =>
  description ?? `Photo from ${author}${place === undefined ? "" : ` in ${place}`}`;

/** One, or rows of two that are equally tall. Their place is kept from the stored size, so nothing moves as they load. */
export function MessagePhotos({ message, photos, alts, isStop, onOpen }: Props) {
  const store = usePhotoPlace().photos;
  const element = useRef<HTMLDivElement>(null);
  const isNear = useNear(element);
  const views = usePhotoViews(
    photos.map(({ id }) => id),
    "preview",
    isNear,
  );
  const numbered = photos.map((photo, index) => ({ photo, index }));
  const rows = [numbered.slice(0, 2), numbered.slice(2)].filter((row) => row.length > 0);
  const failed = photos.filter((_, index) => views[index]!.status === "failed");
  const note = noteOf(views);

  return (
    <div ref={element} className="flex w-full flex-col gap-1 pt-1.5 tablet:max-w-85">
      {rows.map((row) => (
        <div key={row[0]!.index} className="flex items-start gap-1">
          {row.map(({ photo, index }) => {
            const shape = shapeOf(photo);
            const view = views[index]!;
            const box = {
              className: "min-w-0 overflow-hidden rounded-md bg-card ring-1 ring-rule ring-inset",
              style:
                row.length > 1
                  ? { flex: `${shape} 1 0`, aspectRatio: shape }
                  : {
                      width: `min(100%, ${shape * MAX_HEIGHT_REM}rem, max(2.75rem, ${photo.width}px))`,
                      aspectRatio: shape,
                    },
            };
            if (view.status !== "ready" && view.status !== "loading") {
              return (
                <div key={index} {...box}>
                  <p className="flex size-full flex-col gap-1 overflow-y-auto p-2.5 text-xs text-ink-2">
                    <ImageOff aria-hidden size={16} strokeWidth={1.75} className="shrink-0" />
                    {alts[index]}
                  </p>
                </div>
              );
            }
            return (
              <button
                key={index}
                type="button"
                data-photo={index}
                aria-haspopup="dialog"
                tabIndex={isStop ? 0 : -1}
                onClick={() => onOpen(index)}
                {...box}
                className={`focus-ring relative cursor-zoom-in ${box.className}`}
              >
                {view.status === "ready" ? (
                  // eslint-disable-next-line @next/next/no-img-element -- from this tab's memory
                  <img
                    src={view.url}
                    alt={alts[index]}
                    draggable={false}
                    onError={() => store.markBroken(photo.id, "preview")}
                    className="size-full object-contain"
                  />
                ) : (
                  <span className="sr-only">{alts[index]}</span>
                )}
                {photo.type === "image/gif" && (
                  <span className="absolute bottom-2 left-2 rounded-xs bg-shell px-1.5 py-1 font-display text-display-2xs text-shell-text">
                    GIF
                  </span>
                )}
              </button>
            );
          })}
        </div>
      ))}
      {note && <p className="text-sm text-ink-2">{note}</p>}
      {failed.length > 0 && (
        <p className="flex flex-wrap items-center gap-x-3 text-sm text-ink-2">
          {failed.length === 1 ? "A photo didn’t load." : `${failed.length} photos didn’t load.`}
          <button
            type="button"
            tabIndex={isStop ? 0 : -1}
            onClick={() => failed.forEach(({ id }) => store.retry(id, "preview"))}
            className={`${LINK_BUTTON} text-sm-strong text-club-ink`}
          >
            Try again
          </button>
        </p>
      )}
      {message.state === "sending" && <UploadProgress messageKey={message.key} />}
    </div>
  );
}

/** Once for all of a message's photos. */
function noteOf(views: PhotoView[]): string | null {
  const refused = views.find((view) => view.status === "refused");
  if (refused) return PHOTO_REFUSALS[refused.refusal];
  return views.some(({ status }) => status === "off") ? "Photos are switched off right now." : null;
}

function UploadProgress({ messageKey }: { messageKey: string }) {
  const progress = useUploadProgress(messageKey);
  // All of it is there, and the server is looking at it.
  const isUploaded = progress === null || progress === 100;
  return (
    <div className="flex items-center gap-2.5 pt-0.5 text-xs text-ink-2">
      <span
        role="progressbar"
        aria-label="Uploading photos"
        aria-valuenow={progress ?? 100}
        className="h-1.5 flex-1 overflow-hidden rounded-full bg-rule-strong"
      >
        <span
          className="block h-full rounded-full bg-club-ink transition-[width] duration-180 motion-reduce:transition-none"
          style={{ width: `${progress ?? 100}%` }}
        />
      </span>
      {isUploaded ? "Sending…" : `${progress}%`}
    </div>
  );
}
