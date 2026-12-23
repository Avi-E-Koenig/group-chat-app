export type Placed<Message> = { message: Message; startsDay: boolean; grouped: boolean };

const GROUP_WITHIN_MS = 5 * 60 * 1000;
const dayOf = (iso: string) => new Date(iso).toDateString();

/** Marks where a day starts and which messages follow closely enough to share the name above them. */
export function placeMessages<Message extends { authorId: string; createdAt: string }>(
  messages: readonly Message[],
): Placed<Message>[] {
  return messages.map((message, index) => {
    const previous = messages[index - 1];
    const startsDay = !previous || dayOf(previous.createdAt) !== dayOf(message.createdAt);
    const gap = previous ? Date.parse(message.createdAt) - Date.parse(previous.createdAt) : Infinity;
    return {
      message,
      startsDay,
      grouped: !startsDay && previous?.authorId === message.authorId && gap < GROUP_WITHIN_MS,
    };
  });
}

/** "Today · Thu 5 Nov", "Yesterday · Wed 4 Nov", "Tue 3 Nov". */
export function dayLabel(iso: string, now = new Date()): string {
  const day = new Date(iso);
  const date = day.toLocaleDateString("en-GB", { weekday: "short", day: "numeric", month: "short" }).replace(",", "");
  const yesterday = new Date(now);
  yesterday.setDate(now.getDate() - 1);
  if (day.toDateString() === now.toDateString()) return `Today · ${date}`;
  if (day.toDateString() === yesterday.toDateString()) return `Yesterday · ${date}`;
  return date;
}

/** The time today, and before that the day: "18:20", "Tue 3 Nov". */
export const shortTime = (iso: string, now = new Date()): string =>
  new Date(iso).toDateString() === now.toDateString() ? clockTime(iso) : dayLabel(iso, now).replace(/^.* · /, "");

export const clockTime = (iso: string): string =>
  new Date(iso).toLocaleTimeString("en-GB", { hour: "2-digit", minute: "2-digit" });
