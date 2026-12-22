import type { DirectMessage, OpenChannel } from "@/lib/domain/chat";

/** The main channel, then the others from A to Z. They never move while messages come in. */
export const sortChannels = (channels: OpenChannel[]): OpenChannel[] =>
  channels.toSorted(
    (a, b) => Number(b.isMain) - Number(a.isMain) || a.name.localeCompare(b.name, "en") || (a.id < b.id ? -1 : 1),
  );

/** Those where something happened since the page was opened, the latest on top. The server put the others in order. */
export const sortDirect = (list: DirectMessage[], moved: ReadonlyMap<string, number>): DirectMessage[] =>
  list.toSorted((a, b) => (moved.get(b.id) ?? 0) - (moved.get(a.id) ?? 0));

/** The order that is on screen, for as long as someone may be about to press one. New ones go to the end. */
export function holdOrder(shown: string[], wanted: string[]): string[] {
  return [...shown.filter((id) => wanted.includes(id)), ...wanted.filter((id) => !shown.includes(id))];
}
