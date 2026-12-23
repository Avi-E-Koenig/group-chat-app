"use client";

import { Plus } from "lucide-react";
import { useState } from "react";
import { Button } from "@/app/ui/button";
import { Dialog } from "@/app/ui/dialog";
import { Field } from "@/app/ui/field";
import type { Club, Person } from "@/lib/domain/chat";
import type { Counts } from "@/lib/source/unread";
import { Avatar } from "./avatar";
import { CountBadge, countText, directTally } from "./count-badge";
import { sortDirect } from "./list-order";
import { FORMER_MEMBER, PeopleList, PersonRow, ROW_BUTTON, sortPeople } from "./people-list";
import { linkTo } from "./place";
import { useHeldOrder } from "./use-held-order";
import { presenceWord, usePresent } from "./use-presence";

type Props = {
  club: Club;
  clubHref: string;
  viewerId: string;
  people: ReadonlyMap<string, Person>;
  currentId: string | undefined;
  unread: ReadonlyMap<string, Counts>;
  moved: ReadonlyMap<string, number>;
  /** Leaves out what they have read, except where they are. */
  unreadOnly: boolean;
  onMessage: (personId: string) => void;
};

const BESIDE = "[--edge:var(--club)] hover:bg-club-deep hover:[--edge:var(--club-deep)]";

/** Their conversations with one other person, below the club's channels. */
export function DirectMessages({
  club,
  clubHref,
  viewerId,
  people,
  currentId,
  unread,
  moved,
  unreadOnly,
  onMessage,
}: Props) {
  const [choosing, setChoosing] = useState(false);
  const present = usePresent();
  const { order, handlers } = useHeldOrder(sortDirect(club.directMessages, moved).map(({ id }) => id));
  const shown = order.flatMap((id) => {
    const direct = club.directMessages.find((item) => item.id === id);
    return direct && (!unreadOnly || unread.has(id) || id === currentId) ? [direct] : [];
  });
  return (
    <div>
      <div className="flex items-center justify-between pb-2 pl-2.5">
        <h2 className="font-display text-display-2xs uppercase">Direct messages</h2>
        <button
          type="button"
          aria-label="New message"
          title="New message"
          onClick={() => setChoosing(true)}
          className="focus-ring -my-2 grid size-11 place-items-center rounded-sm text-on-club tablet:size-8"
        >
          <Plus aria-hidden size={18} strokeWidth={1.75} />
        </button>
      </div>
      <ul {...handlers} className="flex flex-col gap-1 tablet:gap-0.5">
        {shown.map(({ id, personId }) => {
          const person = (personId && people.get(personId)) || FORMER_MEMBER;
          const state = present.get(person.id);
          const word = person.id && presenceWord(present, person.id);
          const counts = unread.get(id);
          const current = id === currentId;
          return (
            <li key={id}>
              <a
                {...linkTo(`${clubHref}/${id}`)}
                aria-current={current ? "page" : undefined}
                className={`focus-ring flex min-h-11 items-center gap-2 rounded-sm px-2 [--away:var(--presence)] tablet:min-h-9 ${
                  current
                    ? "bg-club-active text-sm-strong text-on-club [--edge:var(--club-active)]"
                    : counts
                      ? `text-sm-strong text-on-club ${BESIDE}`
                      : `text-sm ${BESIDE}`
                }`}
              >
                <Avatar person={person} state={state} className="size-6" />
                <span className="truncate">{person.name}</span>
                {word && <span className="sr-only">, {word.toLowerCase()}</span>}
                {counts && (
                  <span className={`ml-auto ${current ? "tablet:hidden" : ""}`}>
                    <span aria-hidden>
                      <CountBadge {...directTally(counts)} />
                    </span>
                    <span className="sr-only">, {countText(directTally(counts))}</span>
                  </span>
                )}
              </a>
            </li>
          );
        })}
      </ul>
      {choosing && <ChoosePerson {...{ club, viewerId, people, onMessage }} onClose={() => setChoosing(false)} />}
    </div>
  );
}

type ChooseProps = Pick<Props, "club" | "viewerId" | "people" | "onMessage"> & { onClose: () => void };

function ChoosePerson({ club, viewerId, people, onMessage, onClose }: ChooseProps) {
  const [search, setSearch] = useState("");
  const others = sortPeople(
    club,
    viewerId,
    club.memberIds.filter((id) => id !== viewerId).flatMap((id) => people.get(id) ?? []),
  );
  const found = others.filter(({ name }) => name.toLowerCase().includes(search.trim().toLowerCase()));
  return (
    <Dialog title="New message" text={`To someone in ${club.name}. Only the two of you can read it.`} onClose={onClose}>
      {(close) => (
        <div className="flex flex-col gap-4 pt-4">
          <Field
            label="Find someone in the club"
            name="find-person"
            autoComplete="off"
            value={search}
            onChange={(event) => setSearch(event.target.value)}
          />
          {found.length > 0 ? (
            <PeopleList label="People">
              {found.map((person) => (
                <PersonRow key={person.id} person={person} club={club} viewerId={viewerId}>
                  <button
                    type="button"
                    onClick={() => {
                      close();
                      onMessage(person.id);
                    }}
                    className={ROW_BUTTON}
                  >
                    Message<span className="sr-only"> {person.name}</span>
                  </button>
                </PersonRow>
              ))}
            </PeopleList>
          ) : (
            <p className="text-base text-ink-2">
              {others.length === 0 ? "You’re the only one in this club so far." : "Nobody by that name."}
            </p>
          )}
          <Button look="secondary" onClick={close} className="self-end">
            Cancel
          </Button>
        </div>
      )}
    </Dialog>
  );
}
