import { Lock } from "lucide-react";
import type { Club, Person } from "@/lib/domain/chat";
import { namedChannels } from "@/lib/domain/search";
import { FORMER_MEMBER } from "./people-list";

/** Whose names the viewer sees in one of a club's conversations. */
export function namesIn(club: Club, people: readonly Person[], viewerId: string, channelId: string) {
  // Whoever left a direct message stays a former member in it, also when they are back in the club.
  const isClosed = club.directMessages.some(({ id, personId }) => id === channelId && personId === null);
  const isNamed = ({ id }: Person) => id === viewerId || (!isClosed && club.memberIds.includes(id));
  return new Map(people.filter(isNamed).map((person) => [person.id, person]));
}

type Props = { club: Club; channelId: string; inThread: boolean; named: ReadonlyMap<string, Person> };

/** "#thursday-run, in a thread" or "Direct message with Fran", for a message that is shown somewhere else. */
export function MessagePlace({ club, channelId, inThread, named }: Props) {
  const direct = club.directMessages.find(({ id }) => id === channelId);
  if (direct) {
    const other = (direct.personId && named.get(direct.personId)) || FORMER_MEMBER;
    return `Direct message with ${other.name}`;
  }
  const channel = namedChannels(club).find(({ id }) => id === channelId);
  return (
    <>
      {channel?.isPrivate ? (
        <Lock role="img" aria-label="Private:" size={12} strokeWidth={2} className="mr-0.5 inline align-baseline" />
      ) : (
        "#"
      )}
      {channel?.name}
      {inThread && ", in a thread"}
    </>
  );
}
