import type { Person } from "@/lib/domain/chat";
import { Avatar } from "./avatar";
import { presenceWord, usePresent } from "./use-presence";

/** The header is in the club's color on a phone, and on `ground` from a tablet up. */
const BEHIND =
  "[--away:var(--presence)] [--edge:var(--club)] tablet:[--away:var(--ink-3)] tablet:[--edge:var(--ground)]";

export function DirectTitle({ person }: { person: Person }) {
  const present = usePresent();
  // A former member has no id here.
  const word = person.id && presenceWord(present, person.id);
  return (
    <>
      <Avatar person={person} state={present.get(person.id)} className={`my-1 mr-1.5 size-8 ${BEHIND}`} />
      <span className="truncate">{person.name}</span>
      {/* On a phone it gives way to the name, and the avatar's dot still tells. */}
      {word && (
        <span className="ml-2 min-w-0 shrink-999 truncate font-text text-sm font-normal opacity-80 tablet:shrink-0">
          {word}
        </span>
      )}
    </>
  );
}
