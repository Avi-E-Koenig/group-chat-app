import { CircleAlert, Lock } from "lucide-react";
import { type ComponentProps, memo, type ReactNode } from "react";
import { type BodyPart, type Mentionable, parseBody } from "@/lib/domain/body";
import type { Person } from "@/lib/domain/chat";
import { splitLinks } from "@/lib/domain/links";
import { PHOTO_REFUSALS } from "@/lib/domain/photo";
import { clockTime, dayLabel } from "@/lib/domain/timeline";
import type { ViewMessage } from "@/lib/source/chat-source";
import type { PresenceState } from "@/lib/source/presence";
import type { ThreadCounts } from "@/lib/source/unread";
import { Avatar } from "./avatar";
import { LINK_BUTTON } from "./composer";
import { LinkCard, linkOut } from "./link-card";
import { altOf, MessagePhotos } from "./message-photos";
import { FORMER_MEMBER } from "./people-list";
import { ReactionPills } from "./reactions";
import { ThreadSummary } from "./thread-summary";
import { nameOfEmoji, type useEmoji } from "./use-emoji";

/** What a message can ask of its list, by the message's key. */
export type RowHandlers = {
  focus: (key: string) => void;
  enter: (key: string) => void;
  leave: (key: string) => void;
  person: (id: string) => void;
  /** The sheet with all that can be done with it. */
  actions: (key: string) => void;
  photo: (key: string, index: number) => void;
  react: (key: string, emoji: string, on: boolean) => void;
  thread: (messageId: string) => void;
  loadCardImage: (cardId: string) => Promise<string | null>;
  retry: (key: string) => void;
  discard: (key: string) => void;
};

type Props = {
  message: ViewMessage;
  startsDay: boolean;
  /** The name above belongs to this one too. */
  grouped: boolean;
  /** The "New" line stands above it. */
  isFirstNew: boolean;
  /** Set for the first reply of a thread, to stand above it. */
  repliesLabel: string | undefined;
  /** It is what they came to see, among its neighbors. */
  isTarget: boolean;
  /** It is stored and not deleted. */
  canAct: boolean;
  /** Tab leads to it from outside the list. */
  isStop: boolean;
  /** It is that, and the focus is in the list. */
  isActive: boolean;
  isClosed: boolean;
  /** Its author's. */
  state: PresenceState | undefined;
  word: string | null;
  viewerId: string;
  people: ReadonlyMap<string, Person>;
  channels: readonly Mentionable[];
  /** What the conversation is called. */
  place: string | undefined;
  /** What the emoji are called, for a message with one that needs it. */
  emoji: ReturnType<typeof useEmoji>["list"];
  /** As a date string. "Today" is another day tomorrow. */
  today: string;
  /** Not read here, but the times it shows depend on it. */
  zone: string | null;
  hasThreads: boolean;
  unread: ThreadCounts | undefined;
  hasCards: boolean;
  /** What went wrong with it just now. */
  notice: string | undefined;
  /** Always the same ones. */
  on: RowHandlers;
  /** What can be done with it, while that shows. */
  bar: ReactNode;
  /** Takes the place of the text while they edit it. */
  form: ReactNode;
};

/**
 * One message, with the day or the "New" line above it. Drawing 500 of them takes longer than anyone should wait for the
 * one they have just sent, so each is drawn again only when something about it has changed.
 */
export const MessageRow = memo(function MessageRow(props: Props) {
  const { message, startsDay, grouped, isFirstNew, repliesLabel, isTarget, canAct, isStop, isActive, isClosed } = props;
  const { state, word, viewerId, people, channels, place, emoji, today, hasThreads, unread, hasCards } = props;
  const { notice, on, bar, form } = props;
  const { key } = message;
  const author = people.get(message.authorId) ?? FORMER_MEMBER;
  return (
    <li>
      {repliesLabel !== undefined && (
        <p className="flex items-center gap-3 px-3 pt-4 pb-1 text-xs text-ink-2 after:h-px after:flex-1 after:bg-rule">
          {repliesLabel}
        </p>
      )}
      {startsDay && (
        <p className="flex items-center gap-3 px-3 py-4 font-display text-display-xs text-ink-3 uppercase before:h-px before:flex-1 before:bg-rule after:h-px after:flex-1 after:bg-rule">
          {dayLabel(message.createdAt, new Date(today))}
        </p>
      )}
      {isFirstNew && (
        <p data-new-line className="flex items-center gap-2 px-3 pt-2 before:h-px before:flex-1 before:bg-rule-strong">
          <span className="rounded-xs bg-accent px-1.5 py-1 font-display text-display-2xs text-on-accent uppercase">
            New<span className="sr-only"> messages</span>
          </span>
        </p>
      )}
      <article
        data-message={key}
        tabIndex={isStop ? 0 : -1}
        aria-current={isTarget || undefined}
        onFocus={() => on.focus(key)}
        onPointerEnter={({ pointerType }) => pointerType !== "touch" && on.enter(key)}
        onPointerLeave={() => on.leave(key)}
        className={`group focus-ring relative flex scroll-my-4 pointer-coarse:select-none pointer-coarse:[-webkit-touch-callout:none] gap-3 rounded-md px-3 py-1.5 -outline-offset-2 ${
          message.state === "failed"
            ? "bg-danger-tint [--edge:var(--danger-tint)]"
            : isTarget
              ? "bg-card shadow-[inset_0.1875rem_0_0_var(--club-ink)] [--edge:var(--card)]"
              : "hover:bg-card hover:[--edge:var(--card)]"
        } ${grouped ? "" : "mt-2"}`}
      >
        {bar}
        {canAct && !form && (
          // For screen readers, which can't hover, and don't always move the focus or hold.
          <button type="button" tabIndex={-1} onClick={() => on.actions(key)} className="sr-only">
            Open message actions
          </button>
        )}
        {grouped ? (
          <span className="flex w-8 shrink-0 justify-center pt-1.5 font-display text-display-2xs text-ink-3 opacity-0 group-hover:opacity-100 group-focus:opacity-100 tablet:w-10">
            <time dateTime={message.createdAt}>{clockTime(message.createdAt)}</time>
          </span>
        ) : (
          // The same as the name next to it. By keyboard it's Enter on the message, which keeps the list one Tab stop.
          <span onClick={() => author.id && on.person(author.id)} className={author.id && "cursor-pointer"}>
            <Avatar person={author} state={state} />
          </span>
        )}
        <div className="min-w-0 flex-1">
          <h2 className={grouped ? "sr-only" : "flex items-baseline gap-2 text-base-strong"}>
            {author.id && !grouped ? (
              <button
                type="button"
                tabIndex={-1}
                onClick={() => on.person(author.id)}
                className="focus-ring min-w-0 rounded-xs text-left break-words hover:underline"
              >
                {author.name}
              </button>
            ) : (
              <span className="min-w-0 break-words">{author.name}</span>
            )}
            {word && !grouped && <span className="sr-only">, {word.toLowerCase()}</span>}
            {!grouped && (
              <time dateTime={message.createdAt} className="font-display text-display-xs text-ink-3">
                {clockTime(message.createdAt)}
              </time>
            )}
          </h2>
          {form ? (
            form
          ) : message.deleted ? (
            <p className="text-base text-ink-2 italic">Message deleted</p>
          ) : message.photos && !message.body && !message.edited ? null : (
            <p
              className={`text-base break-words whitespace-pre-wrap ${message.state === "sending" ? "text-ink-3" : ""}`}
            >
              <Body parts={parseBody(message.body, people, channels, message.hiddenChannels)} isStop={isActive} />
              {message.edited && <span className="text-xs text-ink-2"> (edited)</span>}
              {message.state === "sending" && !message.photos && <span className="text-xs"> Sending…</span>}
            </p>
          )}
          {!message.deleted && message.photos && (
            <MessagePhotos
              message={message}
              photos={message.photos}
              alts={altsOf(message, viewerId, people, place)}
              isStop={isActive}
              onOpen={(index) => on.photo(key, index)}
            />
          )}
          {!form && !message.deleted && message.preview && hasCards && (
            <Card card={message.preview} body={message.body} isStop={isActive} loadImage={on.loadCardImage} />
          )}
          {!form && !message.deleted && message.reactions && message.reactions.length > 0 && (
            <ReactionPills
              {...{ viewerId, people }}
              nameOf={(character) => nameOfEmoji(character, emoji)}
              isStop={isActive}
              reactions={message.reactions}
              onToggle={isClosed ? undefined : (character, isOn) => on.react(key, character, isOn)}
            />
          )}
          {hasThreads && message.thread && message.id && (
            <ThreadSummary
              threadId={message.id}
              summary={message.thread}
              people={people}
              unread={unread}
              isStop={isActive}
              onOpen={() => on.thread(message.id!)}
            />
          )}
          {notice && (
            <p role="alert" className="pt-1 text-sm text-danger">
              {notice}
            </p>
          )}
          {message.state === "failed" && (
            <p className="flex flex-wrap items-center gap-x-3 text-sm-strong text-danger">
              <span className="flex items-center gap-1.5">
                <CircleAlert aria-hidden size={16} strokeWidth={1.75} />
                Not sent.{message.refusal && ` ${PHOTO_REFUSALS[message.refusal]}`}
              </span>
              {!isClosed && (
                <button type="button" onClick={() => on.retry(key)} className={LINK_BUTTON}>
                  Try again
                </button>
              )}
              <button type="button" onClick={() => on.discard(key)} className={LINK_BUTTON}>
                Delete
              </button>
            </p>
          )}
        </div>
      </article>
    </li>
  );
}, isSameRow);

/** The source makes its messages anew each time, so for those it is what they say that counts. */
function isSameRow(before: Props, after: Props): boolean {
  return (Object.keys(after) as (keyof Props)[]).every((name) =>
    name === "message" || name === "unread"
      ? isSameData(before[name], after[name])
      : Object.is(before[name], after[name]),
  );
}

/** For plain data. Something left out is the same as undefined. */
export function isSameData(a: unknown, b: unknown): boolean {
  if (Object.is(a, b)) return true;
  if (typeof a !== "object" || typeof b !== "object" || a === null || b === null) return false;
  if (Array.isArray(a) !== Array.isArray(b)) return false;
  const [one, other] = [a as Record<string, unknown>, b as Record<string, unknown>];
  return Object.keys({ ...one, ...other }).every((name) => isSameData(one[name], other[name]));
}

/** What its photos are called where they can't be seen. */
export function altsOf(
  { authorId, photos = [] }: ViewMessage,
  viewerId: string,
  people: ReadonlyMap<string, Person>,
  place: string | undefined,
): string[] {
  const name = authorId === viewerId ? "you" : (people.get(authorId)?.name.split(" ")[0] ?? "a former member");
  return photos.map((photo) => altOf(photo, name, place));
}

/** The card belongs to the first link, and leads to the same place, with the "#" part it may have. */
function Card({ body, ...props }: Omit<ComponentProps<typeof LinkCard>, "url"> & { body: string }) {
  const url = splitLinks(body).find((part) => part.url)?.url;
  return url && <LinkCard {...props} url={url} />;
}

function Body({ parts, isStop }: { parts: BodyPart[]; isStop: boolean }) {
  return parts.map((part, index) => {
    if (part.type === "text") {
      return splitLinks(part.text).map(({ text, url }, at) =>
        url === undefined ? (
          text
        ) : (
          <a
            key={`${index} ${at}`}
            {...linkOut(url)}
            // On its own, so that nothing around it can turn the order of its letters around.
            dir="ltr"
            tabIndex={isStop ? 0 : -1}
            className="focus-ring rounded-xs wrap-anywhere text-club-ink underline underline-offset-4"
          >
            {text}
          </a>
        ),
      );
    }
    if (part.type === "person") {
      return (
        <span key={index} className="rounded-xs bg-mention px-0.5 font-semibold">
          @{part.name}
        </span>
      );
    }
    return (
      <span key={index} className="font-semibold text-club-ink">
        {part.isPrivate ? (
          <Lock role="img" aria-label="Private:" size={14} className="mr-0.5 inline align-baseline" />
        ) : (
          "#"
        )}
        {part.name}
      </span>
    );
  });
}
