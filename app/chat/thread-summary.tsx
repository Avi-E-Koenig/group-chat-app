import { MessagesSquare } from "lucide-react";
import { countLabel, MAX_PAGE, type Person } from "@/lib/domain/chat";
import type { ThreadSummary as Summary } from "@/lib/domain/threads";
import { shortTime } from "@/lib/domain/timeline";
import type { ThreadCounts } from "@/lib/source/unread";
import { Avatar } from "./avatar";
import { FORMER_MEMBER } from "./people-list";

const MAX_FACES = 3;
const PILL = "inline-grid h-5 min-w-6 shrink-0 place-items-center rounded-full px-1.5 text-xs-strong";

export const repliesLabel = (count: number) => `${count} ${count === 1 ? "reply" : "replies"}`;

/** Above the replies. An earlier part of a long thread (`isPart`) isn't the latest ones. */
export function repliesTitle({ count, hasEarlier }: { count: number; hasEarlier: boolean }, isPart: boolean): string {
  if (hasEarlier) return isPart ? "Replies" : `The latest ${MAX_PAGE} replies`;
  // Without a count, theirs is on its way.
  return count > 0 ? repliesLabel(count) : "Replies";
}

type SummaryProps = {
  threadId: string;
  summary: Summary;
  people: ReadonlyMap<string, Person>;
  unread: ThreadCounts | undefined;
  /** As for the reactions: only the chosen message's can be reached with Tab. */
  isStop: boolean;
  onOpen: () => void;
};

/** Below a message with replies: who wrote last, how many there are and when the last one came. */
export const ThreadSummary = ({ threadId, summary, people, unread, isStop, onOpen }: SummaryProps) => (
  <button
    type="button"
    data-thread={threadId}
    tabIndex={isStop ? 0 : -1}
    onClick={onOpen}
    className="focus-ring mt-1 -ml-1.5 flex min-h-11 max-w-full items-center gap-2 rounded-md px-1.5 text-left hover:bg-ground tablet:min-h-8"
  >
    <span aria-hidden className="flex shrink-0 gap-0.5">
      {summary.authorIds.slice(0, MAX_FACES).map((id) => (
        <Avatar key={id} person={people.get(id) ?? FORMER_MEMBER} className="size-5" />
      ))}
    </span>
    <span className="shrink-0 text-sm-strong text-club-ink">{repliesLabel(summary.count)}</span>
    {unread && <UnreadPills {...unread} />}
    <span className="truncate text-xs text-ink-2">
      <span className="sr-only">, </span>
      Last <time dateTime={summary.lastAt}>{shortTime(summary.lastAt)}</time>
    </span>
  </button>
);

const UnreadPills = ({ count, mentions }: Pick<ThreadCounts, "count" | "mentions">) => (
  <>
    {mentions > 0 && (
      <span className={`${PILL} bg-accent text-on-accent`}>
        <span aria-hidden>@{countLabel(mentions)}</span>
        <span className="sr-only">, {countLabel(mentions)} mentioning you</span>
      </span>
    )}
    <span className={`${PILL} text-ink ring-1 ring-rule-control ring-inset`}>
      <span>
        <span className="sr-only">, </span>
        {countLabel(count)} new
      </span>
    </span>
  </>
);

/**
 * The way to replies whose message may be far up, or not loaded. The channel's badge counts them, and only opening the
 * thread clears that.
 */
export function UnreadThreads({
  threads,
  onOpen,
}: {
  threads: [string, ThreadCounts][];
  onOpen: (id: string) => void;
}) {
  if (threads.length === 0) return null;
  const sum = (what: "count" | "mentions") => threads.reduce((total, [, counts]) => total + counts[what], 0);
  const [count, mentions] = [sum("count"), sum("mentions")];
  return (
    <button
      type="button"
      onClick={() => onOpen(threads[0]![0])}
      className="focus-ring flex min-h-11 w-full shrink-0 items-center gap-2 border-b border-rule px-4 text-left text-sm -outline-offset-2 hover:bg-card tablet:min-h-9 tablet:px-6 desktop:px-8"
    >
      <MessagesSquare aria-hidden size={16} strokeWidth={1.75} className="shrink-0 text-club-ink" />
      <span className="min-w-0 truncate">
        <span className="font-semibold">
          {countLabel(count)} new {count === 1 ? "reply" : "replies"}
        </span>{" "}
        in {threads.length === 1 ? "a thread" : `${threads.length} threads`}
      </span>
      {mentions > 0 && (
        <span className={`${PILL} bg-accent text-on-accent`}>
          <span aria-hidden>@{countLabel(mentions)}</span>
          <span className="sr-only">, {countLabel(mentions)} mentioning you</span>
        </span>
      )}
      <span className="ml-auto shrink-0 text-sm-strong text-club-ink underline underline-offset-4">
        {threads.length === 1 ? "Open" : "Open the latest"}
      </span>
    </button>
  );
}
