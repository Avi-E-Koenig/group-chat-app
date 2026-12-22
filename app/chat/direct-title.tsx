import type { Person } from "@/lib/domain/chat";
import { Avatar } from "./avatar";

export const DirectTitle = ({ person }: { person: Person }) => (
  <>
    <Avatar person={person} className="mr-1.5 size-8" />
    <span className="truncate">{person.name}</span>
  </>
);
