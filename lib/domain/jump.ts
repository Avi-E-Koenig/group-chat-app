import { type Club, isOpen, type Person } from "./chat.ts";
import { plain } from "./draft.ts";

/** Somewhere the dialog can take them. All of it is on the page already, so it gives nothing new away. */
export type Target = {
  /** Unique, and where it is below the app's address, unless it has to be joined first. */
  path: string;
  kind: "club" | "channel" | "direct" | "join";
  name: string;
  club: Club;
  /** The conversation, if there is one yet. */
  id?: string;
  isPrivate?: boolean;
  person?: Person;
};

const LIMIT = 30;

/** Their clubs with everything in them, the one they are in first. */
export function jumpTargets(clubs: Club[], people: Person[], viewerId: string, currentClubId?: string): Target[] {
  const byId = new Map(people.map((person) => [person.id, person]));
  const ordered = clubs.toSorted((a, b) => Number(b.id === currentClubId) - Number(a.id === currentClubId));
  return ordered.flatMap((club): Target[] => {
    const at = (rest: string) => `${club.id}/${rest}`;
    const started = new Map(club.directMessages.flatMap(({ id, personId }) => (personId ? [[personId, id]] : [])));
    return [
      { path: club.id, kind: "club", name: club.name, club },
      ...club.channels
        .filter(isOpen)
        .map(({ id, name, isPrivate }): Target => ({ path: at(id), kind: "channel", name, club, id, isPrivate })),
      ...club.memberIds.flatMap((personId): Target[] => {
        const person = byId.get(personId);
        if (!person || personId === viewerId) return [];
        const id = started.get(personId);
        const path = at(id ?? `@${encodeURIComponent(personId)}`);
        return [{ path, kind: "direct", name: person.name, club, id, person }];
      }),
      ...club.unjoined.map(({ id, name }): Target => ({ path: at(id), kind: "join", name, club, id })),
    ];
  });
}

const words = (text: string) =>
  plain(text)
    .split(/[^\p{L}\p{N}]+/u)
    .filter(Boolean);

/**
 * What fits the search. Each word of it starts a word of the name, or of the club's for all but one: "race lock" finds
 * race-day in Lockside Runners. Within a club, names that start with it come first.
 */
export function findTargets(targets: Target[], search: string): Target[] {
  const wanted = words(search);
  if (wanted.length === 0) return [];
  const found = targets.flatMap((target) => {
    const own = words(target.name);
    const all = target.kind === "club" ? own : [...own, ...words(target.club.name)];
    const starts = (list: string[], word: string) => list.some((item) => item.startsWith(word));
    if (!wanted.every((word) => starts(all, word)) || !wanted.some((word) => starts(own, word))) return [];
    return [{ target, isFirst: own[0]!.startsWith(wanted[0]!) }];
  });
  const clubs = [...new Set(targets.map(({ club }) => club.id))];
  return found
    .toSorted(
      (a, b) =>
        clubs.indexOf(a.target.club.id) - clubs.indexOf(b.target.club.id) || Number(b.isFirst) - Number(a.isFirst),
    )
    .map(({ target }) => target)
    .slice(0, LIMIT);
}

type Counted = { count: number; mentions: number };

/** Before they type: what is unread, the loudest first, and then where they were last. Not where they are. */
export function suggestTargets(
  targets: Target[],
  unread: ReadonlyMap<string, Counted>,
  recent: string[],
  currentId?: string,
): Target[] {
  const isLoud = ({ id, kind }: Target) => kind === "direct" || unread.get(id!)!.mentions > 0;
  const known = targets.filter(({ id, kind }) => id && id !== currentId && kind !== "join");
  const waiting = known.filter(({ id }) => unread.has(id!)).toSorted((a, b) => Number(isLoud(b)) - Number(isLoud(a)));
  const before = recent.flatMap((id) => known.find((target) => target.id === id && !unread.has(id)) ?? []);
  return [...waiting, ...before].slice(0, 12);
}
