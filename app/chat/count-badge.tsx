import { countLabel } from "@/lib/domain/chat";
import type { Counts } from "@/lib/source/unread";

const PILL = "inline-grid h-5 min-w-6 place-items-center rounded-full px-1.5 text-xs-strong";

/** A mention is filled and says "@", an ordinary count is only outlined, so color isn't the only difference. */
export function CountBadge({ count, mentions }: Counts) {
  return (
    <span className="flex shrink-0 items-center gap-1">
      {mentions > 0 && <span className={`${PILL} bg-accent text-on-accent`}>@{countLabel(mentions)}</span>}
      <span className={`${PILL} text-on-club ring-1 ring-on-club-muted ring-inset`}>{countLabel(count)}</span>
    </span>
  );
}

/** "3 unread", "3 unread, 1 mentions you". */
export const countText = ({ count, mentions }: Counts): string =>
  `${countLabel(count)} unread${mentions > 0 ? `, ${countLabel(mentions)} ${mentions === 1 ? "mentions" : "mention"} you` : ""}`;
