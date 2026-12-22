import type { Club } from "./chat.ts";
/** What a club looks like, and how big things may get. The limits are enforced in the database (`access` functions). */

export const CRESTS = {
  run: "Running",
  game: "Games",
  book: "Books",
  film: "Film",
  bike: "Cycling",
  climb: "Mountains",
  music: "Music",
  photo: "Photos",
  food: "Food",
  garden: "Gardening",
  dice: "Board games",
  art: "Art",
};
export type CrestName = keyof typeof CRESTS;

/** The pairs in `starter/tokens.css`. `neutral` is for screens without a club. */
export const COLOR_PAIRS = {
  towpath: "Green and yellow",
  slate: "Slate and orange",
  oxblood: "Dark red and gold",
  petrol: "Petrol and coral",
  plum: "Plum and mint",
  midnight: "Navy and pink",
  lagoon: "Teal and peach",
  cocoa: "Brown and sky blue",
};

export const MAX_CLUBS = 10;
export const MAX_CHANNEL_NAME = 40;
export const MAX_TOPIC = 200;
export const MAX_CLUB_NAME = 60;
export const MAX_CLUB_DESCRIPTION = 200;

/** What someone chooses for their club. */
export type ClubDetails = { name: string; description: string; crest: string; colorPair: string };

/** Null for anything the form wouldn't send. */
export function parseClubDetails(input: Record<string, unknown>): ClubDetails | null {
  const { crest, colorPair } = input;
  const name = typeof input.name === "string" ? input.name.trim() : "";
  const description = typeof input.description === "string" ? input.description.trim() : "";
  if (!name || name.length > MAX_CLUB_NAME || description.length > MAX_CLUB_DESCRIPTION) return null;
  if (typeof crest !== "string" || !Object.hasOwn(CRESTS, crest)) return null;
  if (typeof colorPair !== "string" || !Object.hasOwn(COLOR_PAIRS, colorPair)) return null;
  return { name, description, crest, colorPair };
}

/** Why someone can't start or join a club. */
export const REFUSALS = {
  "too-many-clubs": `You’re in ${MAX_CLUBS} clubs, which is the most anyone can be in.`,
  "too-many-channels": "You’d be in more than 150 channels, which is the most anyone can be in. Leave a few first.",
  "club-full": "This club is full. It already has 200 members.",
  "too-many-created": "You’ve made 20 channels in this club, which is the most anyone can make.",
  "name-taken": "This club already has a public channel with that name.",
  "too-many-new-messages":
    "You’ve started 20 conversations today, which is the most anyone can start. Try again tomorrow.",
  "person-has-too-many": "They’re in 150 channels, which is the most anyone can be in.",
};
export type Refusal = keyof typeof REFUSALS;

/** What starting or joining a club comes to. */
export type Entry = { clubId: string } | { refusal: Refusal };

/** Someone else, from the club or from a channel both are in. The database has the last word. */
export const mayRemove = ({ role, ownerId, adminIds }: Pick<Club, "role" | "ownerId" | "adminIds">, personId: string) =>
  role === "owner" || (role === "admin" && personId !== ownerId && !adminIds.includes(personId));

export type ChannelDetails = { name: string; topic: string };
/** Whether something about a channel worked, and which channel it was. */
export type ChannelEntry = { channelId: string } | { refusal: Refusal };

/** "#Kit swap" becomes "kit-swap". */
export const channelName = (text: string): string =>
  text.trim().replace(/^#+/, "").trim().replace(/\s+/g, "-").toLowerCase();

/** Null for anything the form wouldn't send. */
export function parseChannelDetails(input: Record<string, unknown>): ChannelDetails | null {
  const name = typeof input.name === "string" ? channelName(input.name) : "";
  const topic = typeof input.topic === "string" ? input.topic.trim() : "";
  if (!/^[\p{L}\p{N}][\p{L}\p{M}\p{N}_-]*$/u.test(name) || name.length > MAX_CHANNEL_NAME || topic.length > MAX_TOPIC)
    return null;
  return { name, topic };
}

/** Finds the code in a pasted link, or in the code by itself. */
export const inviteCodeIn = (text: string): string | null =>
  /(?:^|\/join\/)([\da-f]{32})\/?$/.exec(text.trim())?.[1] ?? null;
