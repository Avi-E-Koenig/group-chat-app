import { type BodyPart, bodyText, type Mentionable, parseBody } from "./body.ts";
import { type Club, isOpen, type Person, type Row } from "./chat.ts";

/** Results at a time. */
export const SEARCH_PAGE = 20;
/** Longer words in a message count only up to here, so a search can't have one. */
export const MAX_WORD = 64;
export const MAX_WORDS = 10;
/** Characters in all. */
export const MAX_SEARCH = 200;

/** A message that fits, and where it is. A result in a thread has a `parentId`. */
export type SearchHit = { channelId: string; row: Row };
/** Where the next page starts: after this message. */
export type SearchFrom = { createdAt: string; id: string };
export type SearchPage = { hits: SearchHit[]; hasMore: boolean };

/** `access.search_words` in the database splits a message in exactly this way, with the same Unicode rules. */
const TERM = /<([@#][\w-]+)>|([\p{Alphabetic}\p{Nd}]+)/gu;
const WORD = /[\p{Alphabetic}\p{Nd}]+/gu;
/** A sigma has another form at the end of a word, and what they have typed so far may not be the end. */
const fold = (text: string) => text.toLowerCase().replaceAll("ς", "σ");
const asWord = (text: string) => [...fold(text)].slice(0, MAX_WORD).join("");
const wordsOf = (text: string) => [...text.normalize("NFC").matchAll(WORD)].map(([word]) => word);

/**
 * What someone is looking for, or null when it is too much: leaving some of it out would find messages without all of
 * the words. Accents count: "zoe" doesn't find "Zoë".
 */
export function searchWords(text: string): string[] | null {
  if (text.length > MAX_SEARCH) return null;
  const words = [...new Set(wordsOf(text).map(fold))];
  return words.length > MAX_WORDS || words.some((word) => [...word].length > MAX_WORD) ? null : words;
}

/** One word, and the mentions that show a name with it. */
export type Wanted = { word: string; mentions: string[] };

/** `people` and `channels` are those whose names the viewer sees in this club, and nobody else's. */
export function wantedIn(
  words: string[],
  people: readonly Pick<Person, "id" | "name">[],
  channels: readonly { id: string; name: string }[],
): Wanted[] {
  return words.map((word) => ({
    word,
    mentions: [
      ...people
        .filter(({ name }) => wordsOf(name).some((own) => asWord(own).startsWith(word)))
        .map(({ id }) => `@${id}`),
      ...channels
        .filter(({ name }) => wordsOf(name).some((own) => asWord(own).startsWith(word)))
        .map(({ id }) => `#${id}`),
    ],
  }));
}

/** In a conversation with someone who has left, that person has no name any more. */
export const withoutOthers = (wanted: Wanted[], viewerId: string): Wanted[] =>
  wanted.map(({ word, mentions }) => ({
    word,
    mentions: mentions.filter((mention) => !mention.startsWith("@") || mention === `@${viewerId}`),
  }));

/** Every word starts a word of the message, or of a name in it. */
export function fits(body: string, wanted: Wanted[]): boolean {
  // A mention stays a token, "@ann", because its name can change.
  const terms = [...body.normalize("NFC").matchAll(TERM)].map(([, mention, word]) => mention ?? asWord(word!));
  return wanted.every(({ word, mentions }) =>
    terms.some((term) => (/^[@#]/.test(term) ? mentions.includes(term) : term.startsWith(word))),
  );
}

export type Piece = { text: string; isMatch: boolean };

/** Shown before the first match, and in all. */
const LEAD = 40;
const LENGTH = 180;

/** The message as people read it, from just before the first match, with what matches marked. */
export function excerpt(
  body: string,
  words: string[],
  people: ReadonlyMap<string, Person>,
  channels: readonly Mentionable[],
  hidden?: readonly string[],
): Piece[] {
  const pieces = parseBody(body.normalize("NFC"), people, channels, hidden).flatMap((part) => markWords(part, words));
  const all = pieces.map(({ text }) => text).join("");
  let before = 0;
  for (const { text, isMatch } of pieces) {
    if (isMatch) break;
    before += text.length;
  }
  if (before === all.length) before = 0;
  // From the start of a word. A match near the beginning needs no cut.
  const cut = before > LEAD ? before - LEAD : 0;
  const start = cut === 0 ? 0 : whole(all, Math.min(before, cut + (/^\S*\s+/.exec(all.slice(cut))?.[0].length ?? 0)));
  const end = whole(all, start + LENGTH);
  let at = 0;
  const shown = pieces.flatMap(({ text, isMatch }) => {
    const from = at;
    at += text.length;
    const visible = text.slice(Math.max(0, start - from), Math.max(0, end - from));
    return visible ? [{ text: visible, isMatch }] : [];
  });
  if (start > 0) shown.unshift({ text: "…", isMatch: false });
  if (end < all.length) shown.push({ text: "…", isMatch: false });
  return shown;
}

/** Not in the middle of an emoji. */
const whole = (text: string, at: number) => (/[\uDC00-\uDFFF]/.test(text[at] ?? "") ? at + 1 : at);

function markWords(part: BodyPart, words: string[]): Piece[] {
  const text = part.type === "channel" && !part.isPrivate ? `#${part.name}` : bodyText([part]);
  const pieces: Piece[] = [];
  let from = 0;
  for (const { 0: found, index } of text.matchAll(WORD)) {
    if (!words.some((word) => asWord(found).startsWith(word))) continue;
    pieces.push({ text: text.slice(from, index), isMatch: false }, { text: found, isMatch: true });
    from = index + found.length;
  }
  return [...pieces, { text: text.slice(from), isMatch: false }].filter(({ text }) => text !== "");
}

/** The names of this club that its viewer can read. */
export const namedChannels = ({ channels, unjoined }: Pick<Club, "channels" | "unjoined">) => [
  ...channels.filter(isOpen),
  ...unjoined,
];
