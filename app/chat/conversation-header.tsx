import { ArrowLeft, PanelLeft, Search } from "lucide-react";
import type { ReactNode } from "react";
import { isLit, type Tally } from "@/lib/domain/badge";
import { CountBadge, countText } from "./count-badge";
import { MutedMark } from "./level-control";

type Props = {
  title: ReactNode;
  topic?: string;
  /** Said beside the title on a phone, where the header has no bell. */
  isMuted?: boolean;
  /** In the club's other channels and direct messages. */
  unreadElsewhere: Tally;
  onBack: () => void;
  /** Between a phone and a desktop, the channel list opens over the conversation. */
  onList: () => void;
  isListOpen: boolean;
  onSearch: () => void;
  children?: ReactNode;
};

export const ConversationHeader = ({
  title,
  topic,
  isMuted = false,
  unreadElsewhere,
  onBack,
  onList,
  isListOpen,
  onSearch,
  children,
}: Props) => (
  <header className="relative flex min-h-14 items-center gap-1 bg-club px-2 text-on-club [--focus-color:var(--accent)] tablet:gap-3 tablet:border-b tablet:border-rule tablet:bg-ground tablet:px-6 tablet:py-4 tablet:text-ink tablet:[--focus-color:var(--club-ink)] desktop:px-8">
    <button
      type="button"
      data-back
      onClick={onBack}
      className="focus-ring flex h-11 min-w-11 shrink-0 items-center justify-center gap-1 rounded-md tablet:hidden"
    >
      <ArrowLeft aria-hidden size={20} strokeWidth={1.75} />
      <span className="sr-only">Back to channels{isLit(unreadElsewhere) && `, ${countText(unreadElsewhere)}`}</span>
      {isLit(unreadElsewhere) && (
        <span aria-hidden>
          <CountBadge {...unreadElsewhere} />
        </span>
      )}
    </button>
    <button
      type="button"
      data-list-button
      aria-expanded={isListOpen}
      onClick={onList}
      className="focus-ring hidden h-9 min-w-11 shrink-0 items-center justify-center gap-2 rounded-md bg-club px-2.5 text-on-club hover:bg-club-active tablet:flex desktop:hidden"
    >
      <PanelLeft aria-hidden size={18} strokeWidth={1.75} />
      <span className="sr-only">Channels{isLit(unreadElsewhere) && `, ${countText(unreadElsewhere)}`}</span>
      {isLit(unreadElsewhere) && (
        <span aria-hidden>
          <CountBadge {...unreadElsewhere} />
        </span>
      )}
    </button>
    <div className="min-w-0 flex-1">
      <div className="flex items-center gap-1.5">
        {/* `truncate` is on the name in the title, because it can't shorten what is directly in a flex box. */}
        <h1 className="flex min-w-0 items-center gap-1 overflow-hidden font-display text-[1.5rem] leading-tight font-bold whitespace-nowrap tablet:text-[1.875rem] desktop:text-display-lg desktop:leading-tight">
          {title}
        </h1>
        {isMuted && (
          <span className="shrink-0 tablet:hidden">
            <MutedMark />
          </span>
        )}
      </div>
      {topic !== undefined && <p className="hidden truncate pt-0.5 text-sm text-ink-2 desktop:block">{topic}</p>}
    </div>
    {/* From a desktop up, the channel list next to this has the search. */}
    <button
      type="button"
      onClick={onSearch}
      aria-label="Search"
      title="Search"
      className="focus-ring grid size-11 shrink-0 place-items-center rounded-md tablet:hover:bg-card desktop:hidden"
    >
      <Search aria-hidden size={20} strokeWidth={1.75} />
    </button>
    {children}
  </header>
);
