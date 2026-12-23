import type { ReactNode } from "react";
import type { Club, Person } from "@/lib/domain/chat";
import { Avatar } from "./avatar";
import { presenceWord, usePresent } from "./use-presence";

/** Scrolls on its own, so that what belongs to the whole dialog stays in view. */
export function PeopleList({ label, children }: { label: string; children: ReactNode }) {
  return (
    <ul className="relative -mx-2 flex max-h-[40dvh] flex-col overflow-y-auto px-2" tabIndex={0} aria-label={label}>
      {children}
    </ul>
  );
}

type PersonRowProps = {
  person: Person;
  club: Club;
  viewerId: string;
  /** Makes the person themselves a button. */
  onOpen?: () => void;
  children?: ReactNode;
};

export function PersonRow({ person, club, viewerId, onOpen, children }: PersonRowProps) {
  const present = usePresent();
  // Someone who left can still be on a list. Whether they are around is no longer this club's to know.
  const isHere = person.id === viewerId || club.memberIds.includes(person.id);
  const notes = [roleOf(club, person.id), isHere && presenceWord(present, person.id)].filter(Boolean);
  const who = (
    <>
      <Avatar person={person} state={isHere ? present.get(person.id) : undefined} />
      <span className="min-w-0 flex-1">
        <span className="block truncate text-sm-strong">
          {person.name}
          {person.id === viewerId && " (you)"}
        </span>
        {notes.length > 0 && <span className="block text-xs text-ink-2">{notes.join(" · ")}</span>}
      </span>
    </>
  );
  return (
    <li className="flex min-h-14 items-center gap-3 py-1">
      {onOpen ? (
        <button
          type="button"
          onClick={onOpen}
          className="focus-ring -ml-1.5 flex min-h-12 min-w-0 flex-1 items-center gap-3 rounded-md px-1.5 text-left hover:bg-card hover:[--edge:var(--card)]"
        >
          {who}
        </button>
      ) : (
        who
      )}
      {children}
    </li>
  );
}

export function roleOf(club: Pick<Club, "ownerId" | "adminIds">, id: string): "Owner" | "Admin" | null {
  return id === club.ownerId ? "Owner" : club.adminIds.includes(id) ? "Admin" : null;
}

/** The viewer first, then the owner and admins. */
export function sortPeople(club: Club, viewerId: string, people: Person[]): Person[] {
  const rank = ({ id }: Person) => (id === viewerId ? 0 : id === club.ownerId ? 1 : club.adminIds.includes(id) ? 2 : 3);
  return people.toSorted((a, b) => rank(a) - rank(b) || a.name.localeCompare(b.name));
}

/** Someone who has left the club: they may still be in another one, but here they no longer have a name. */
export const FORMER_MEMBER: Person = { id: "", name: "Former member", avatarSeed: "former-member" };

export const ROW_BUTTON =
  "focus-ring min-h-11 shrink-0 rounded-sm border border-rule-strong bg-ground px-3 text-sm-strong hover:bg-card aria-disabled:opacity-60 tablet:min-h-8";
