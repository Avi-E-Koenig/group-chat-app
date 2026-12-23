import { useEffect, useRef, useState } from "react";
import type { LinkPreview } from "@/lib/domain/links";

/** Above the text from here on. A smaller or narrower image, often a logo, stands next to it. */
const WIDE_PX = 400;
const WIDE_RATIO = 1.3;

/** From the edge of the list, which `rootMargin` doesn't look at. TypeScript doesn't know it yet. */
const NEARBY: IntersectionObserverInit & { scrollMargin: string } = { scrollMargin: "300px" };

type Props = {
  card: LinkPreview;
  url: string;
  /** The list is one Tab stop, so only the chosen message's links can be reached with Tab. */
  isStop: boolean;
  loadImage: (cardId: string) => Promise<string | null>;
};

/** What a link leads to. The title is the link, and covers the whole card. The image says nothing. */
export function LinkCard({ card, url, isStop, loadImage }: Props) {
  const { id, title, description, siteName, image } = card;
  const isWide = image !== null && image.width >= WIDE_PX && image.width / image.height >= WIDE_RATIO;
  return (
    <div
      data-card
      className={`relative mt-1.5 mb-1 flex max-w-88 rounded-md border border-rule-strong bg-ground hover:border-club-ink ${isWide ? "flex-col" : ""}`}
    >
      {image && <CardImage key={id} id={id} isWide={isWide} load={loadImage} />}
      <div className="flex min-w-0 flex-1 flex-col gap-1 px-3 py-2.5">
        {/* The host is never cut off, because the page itself says what it is called. */}
        <p className="flex gap-1.5 text-xs text-ink-2">
          <span className="max-w-full shrink-0 wrap-anywhere">{new URL(url).hostname}</span>
          {siteName && <span className="min-w-0 truncate">· {siteName}</span>}
        </p>
        <a
          {...linkOut(url)}
          tabIndex={isStop ? 0 : -1}
          className="line-clamp-2 text-base-strong wrap-anywhere text-club-ink outline-none after:absolute after:inset-0 after:rounded-md after:outline-2 after:outline-offset-2 after:outline-transparent focus-visible:after:outline-(--focus-color,var(--club-ink))"
        >
          {title}
        </a>
        {description && <p className="line-clamp-2 text-sm wrap-anywhere text-ink-2">{description}</p>}
      </div>
    </div>
  );
}

/** Its space stays the same while it loads and when it can't. */
function CardImage({ id, isWide, load }: { id: string; isWide: boolean; load: Props["loadImage"] }) {
  const frame = useRef<HTMLSpanElement>(null);
  const [source, setSource] = useState<string | null>(null);

  useEffect(() => {
    let isOver = false;
    // Only near the screen: every image counts as traffic.
    const observer = new IntersectionObserver((entries) => {
      if (!entries.at(-1)!.isIntersecting) return;
      observer.disconnect();
      void load(id).then((loaded) => !isOver && setSource(loaded));
    }, NEARBY);
    observer.observe(frame.current!);
    return () => {
      isOver = true;
      observer.disconnect();
    };
    // `load` is a new function each time, and always does the same.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [id]);

  return (
    <span
      ref={frame}
      className={`block shrink-0 overflow-hidden bg-card ${isWide ? "aspect-[1.91] w-full rounded-t-[calc(var(--radius-md)-1px)]" : "relative w-20 rounded-l-[calc(var(--radius-md)-1px)]"}`}
    >
      {source && (
        // eslint-disable-next-line @next/next/no-img-element -- it is in memory already
        <img
          src={source}
          alt=""
          onError={() => setSource(null)}
          className={`size-full object-cover ${isWide ? "" : "absolute inset-0"}`}
        />
      )}
    </span>
  );
}

/** For an address from somebody else: the other site hears nothing about this one and can't reach back into it. */
export const linkOut = (url: string) => ({ href: url, target: "_blank", rel: "noopener noreferrer" });
