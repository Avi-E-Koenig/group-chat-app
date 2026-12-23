"use client";

import { Dialog } from "@/app/ui/dialog";
import { Button } from "@/app/ui/button";
import type { Person } from "@/lib/domain/chat";
import type { Reaction } from "@/lib/domain/reactions";
import { Avatar } from "./avatar";
import { FORMER_MEMBER } from "./people-list";

type Shared = {
  reactions: readonly Reaction[];
  viewerId: string;
  people: ReadonlyMap<string, Person>;
  nameOf: (emoji: string) => string;
};

/** You first, then in the order they came. */
const reactors = ({ by }: Reaction, viewerId: string, people: Shared["people"]) =>
  by
    .toSorted((a, b) => Number(b === viewerId) - Number(a === viewerId))
    .map((id) => ({ id, person: people.get(id) ?? FORMER_MEMBER, isYou: id === viewerId }));

type PillsProps = Shared & {
  /** The list is one Tab stop, so only the chosen message's pills can be reached with Tab. */
  isStop: boolean;
  /** Left out where nobody can react any more. */
  onToggle?: (emoji: string, on: boolean) => void;
};

export const ReactionPills = ({ reactions, viewerId, people, nameOf, isStop, onToggle }: PillsProps) => (
  <ul aria-label="Reactions" className="flex flex-wrap gap-1.5 pt-1.5 pb-0.5">
    {reactions.map((reaction) => {
      const { emoji, by } = reaction;
      const isMine = by.includes(viewerId);
      const label = `${by.length} ${nameOf(emoji)} ${by.length === 1 ? "reaction" : "reactions"}`;
      const names = reactors(reaction, viewerId, people).map(({ person, isYou }) => (isYou ? "You" : person.name));
      const look = `flex h-7 items-center gap-1.5 rounded-full border px-2.5 text-xs-strong ${
        isMine ? "border-club-ink bg-card" : "border-rule-strong bg-ground"
      }`;
      const content = (
        <>
          <span aria-hidden className="font-emoji text-sm leading-none">
            {emoji}
          </span>
          <span aria-hidden className="min-w-[1ch] text-center">
            {by.length}
          </span>
        </>
      );
      return (
        <li key={emoji}>
          {onToggle ? (
            <button
              type="button"
              aria-label={label}
              aria-pressed={isMine}
              title={names.join(", ")}
              tabIndex={isStop ? 0 : -1}
              onClick={() => onToggle(emoji, !isMine)}
              className={`focus-ring ${look} hover:bg-card`}
            >
              {content}
            </button>
          ) : (
            <span title={names.join(", ")} className={look}>
              <span className="sr-only">{label}</span>
              {content}
            </span>
          )}
        </li>
      );
    })}
  </ul>
);

export const WhoReacted = ({ reactions, viewerId, people, nameOf, onClose }: Shared & { onClose: () => void }) => (
  <Dialog title="Who reacted" onClose={onClose}>
    {(close) => (
      <>
        <div
          // It can be longer than the screen, and then the keyboard has to be able to scroll it.
          tabIndex={0}
          role="group"
          aria-label="Reactions"
          className="focus-ring mt-3 max-h-[60vh] overflow-y-auto rounded-sm"
        >
          {reactions.length === 0 && <p className="text-base text-ink-2">Nobody any more.</p>}
          {reactions.map((reaction) => (
            <section key={reaction.emoji} className="border-t border-rule py-3 first:border-t-0 first:pt-0">
              <h3 className="flex items-center gap-2 text-sm-strong">
                <span aria-hidden className="font-emoji text-lg leading-none">
                  {reaction.emoji}
                </span>
                <span className="first-letter:uppercase">{nameOf(reaction.emoji)}</span>
                <span className="text-ink-2">{reaction.by.length}</span>
              </h3>
              <ul className="flex flex-col gap-2 pt-2">
                {reactors(reaction, viewerId, people).map(({ id, person, isYou }) => (
                  <li key={id} className="flex items-center gap-2.5 text-base">
                    <Avatar person={person} className="size-6" />
                    <span className="min-w-0 break-words">{isYou ? "You" : person.name}</span>
                  </li>
                ))}
              </ul>
            </section>
          ))}
        </div>
        <div className="flex justify-end pt-4">
          <Button look="secondary" onClick={close}>
            Close
          </Button>
        </div>
      </>
    )}
  </Dialog>
);
