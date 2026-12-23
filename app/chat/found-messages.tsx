import { Lock } from "lucide-react";
import { type Club, type Person } from "@/lib/domain/chat";
import { excerpt, MAX_SEARCH, MAX_WORD, MAX_WORDS, namedChannels, type SearchHit } from "@/lib/domain/search";
import { shortTime } from "@/lib/domain/timeline";
import type { SearchView } from "@/lib/source/search";
import { Avatar } from "./avatar";
import { LINK_BUTTON } from "./composer";
import { FORMER_MEMBER } from "./people-list";

type Props = {
  club: Club;
  people: Person[];
  viewerId: string;
  hits: SearchHit[];
  words: string[];
  /** Null when there are no more. */
  more: SearchView["more"] | null;
  /** The options of the whole list are numbered: this is the first one's number, and `id` what they all start with. */
  first: number;
  id: string;
  chosen: number;
  onChoose: (index: number) => void;
};

/** The options for the messages of a club, in the club's own colors. */
export function FoundMessages({ club, people, viewerId, hits, words, more, first, id, chosen, onChoose }: Props) {
  const inClub = new Map(
    people.filter((person) => person.id === viewerId || club.memberIds.includes(person.id)).map((p) => [p.id, p]),
  );
  const onlyViewer = new Map([...inClub].filter(([personId]) => personId === viewerId));
  const channels = [...club.channels, ...club.unjoined];
  const option = (index: number) => ({
    id: `${id}-${index}`,
    role: "option",
    "aria-selected": index === chosen,
    // Keeps the focus, and a phone's keyboard, where it is.
    onPointerDown: (event: { preventDefault: () => void }) => event.preventDefault(),
    onClick: () => onChoose(index),
  });
  const look = (index: number) => (index === chosen ? "bg-card" : "hover:bg-card");

  return (
    <ul role="group" aria-labelledby={`${id}-messages`} data-club={club.colorPair} className="text-ink">
      <li role="presentation" id={`${id}-messages`} className="truncate px-2.5 pt-3 pb-1.5 text-xs text-ink-2">
        Messages in {club.name}
      </li>
      {hits.map(({ channelId, row }, index) => {
        const direct = club.directMessages.find((dm) => dm.id === channelId);
        // Whoever left a direct message stays a former member in it, also when they are back in the club.
        const named = direct?.personId === null ? onlyViewer : inClub;
        const author = named.get(row.authorId) ?? FORMER_MEMBER;
        const other = (direct?.personId && named.get(direct.personId)) || FORMER_MEMBER;
        const channel = namedChannels(club).find((item) => item.id === channelId);
        return (
          <li
            key={row.id}
            {...option(first + index)}
            className={`flex cursor-pointer gap-2.5 rounded-md px-2.5 py-2 ${look(first + index)}`}
          >
            <Avatar person={author} className="size-7" />
            <span className="min-w-0 flex-1">
              <span className="flex items-baseline gap-2">
                <span className="truncate text-base-strong">{author.name}</span>
                <span className="sr-only">, </span>
                <time dateTime={row.createdAt} className="ml-auto shrink-0 text-xs text-ink-2">
                  {shortTime(row.createdAt)}
                </time>
              </span>
              <span className="block truncate text-xs text-ink-2">
                <span className="sr-only">, </span>
                {direct ? (
                  `Direct message with ${other.name}`
                ) : (
                  <>
                    {channel?.isPrivate ? (
                      <Lock
                        role="img"
                        aria-label="Private:"
                        size={12}
                        strokeWidth={2}
                        className="mr-0.5 inline align-baseline"
                      />
                    ) : (
                      "#"
                    )}
                    {channel?.name}
                    {row.parentId && ", in a thread"}
                  </>
                )}
                <span className="sr-only">: </span>
              </span>
              <span className="line-clamp-3 pt-0.5 text-sm break-words">
                {excerpt(row.body, words, named, channels, row.hiddenChannels).map(({ text, isMatch }, at) =>
                  isMatch ? (
                    <mark key={at} className="bg-transparent font-bold text-club-ink">
                      {text}
                    </mark>
                  ) : (
                    text
                  ),
                )}
              </span>
            </span>
          </li>
        );
      })}
      {more !== null && (
        <li
          {...option(first + hits.length)}
          className={`flex min-h-11 cursor-pointer items-center justify-center rounded-md px-2.5 text-sm-strong text-club-ink ${look(first + hits.length)}`}
        >
          {
            {
              idle: "Show more messages",
              loading: "Loading more messages…",
              failed: "More messages didn’t load. Try again",
            }[more]
          }
        </li>
      )}
    </ul>
  );
}

/** What there is to say about the search when it has nothing to show. */
export function SearchNote({ club, view, onRetry }: { club: Club; view: SearchView; onRetry: () => void }) {
  if (view.hits.length > 0) return null;
  if (view.status === "loading") return <p className="text-sm text-ink-2">Searching messages…</p>;
  if (view.status === "refused") {
    return (
      <p role="alert" className="text-sm text-danger">
        That’s too much to look for in messages. Use at most {MAX_WORDS} words of up to {MAX_WORD} characters, and{" "}
        {MAX_SEARCH} characters in all.
      </p>
    );
  }
  if (view.status === "failed") {
    return (
      <p role="alert" className="text-sm text-danger">
        The messages couldn’t be searched.{" "}
        <button type="button" onClick={onRetry} className={LINK_BUTTON}>
          Try again
        </button>
      </p>
    );
  }
  return (
    <p className="text-sm text-ink-2">
      {view.status === "ready"
        ? `No messages in ${club.name} match. Try fewer words, or only the start of one.`
        : "Type a few letters to search the messages too."}
    </p>
  );
}
