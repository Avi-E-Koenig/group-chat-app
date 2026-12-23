import { type Mentionable, messageText } from "./body.ts";
import type { Person, Row } from "./chat.ts";
import type { Meetup, MeetupTime } from "./meetup.ts";
import { excerpt, type SearchFrom } from "./search.ts";

/** Rows at a time. */
export const ACTIVITY_PAGE = 30;

type PlannedMeetup = MeetupTime & Pick<Meetup, "title" | "place">;

/** Something that was about the viewer. It says where to look, and what is there comes from there on every read. */
export type Activity = {
  id: string;
  channelId: string;
  /** When they were told. Another change to the same meet-up renews it. */
  createdAt: string;
} & (
  | { kind: "mention" | "reply"; row: Row }
  | {
      kind: "meetup_changed" | "meetup_canceled";
      /** Null once the channel has planned another one, because nobody sees the old one any more. */
      meetup: PlannedMeetup | null;
      seen: boolean;
    }
);
/** Where the next page starts: after this one. */
export type ActivityFrom = SearchFrom;
export type ActivityPage = { items: Activity[]; hasMore: boolean };

/** What a message looks like in a row. One with only photos says what they show. */
export const activityText = (
  row: Row,
  people: ReadonlyMap<string, Person>,
  channels: readonly Mentionable[],
): string =>
  row.body
    ? excerpt(row.body, [], people, channels, row.hiddenChannels)
        .map(({ text }) => text)
        .join("")
    : messageText(row, people, channels);
