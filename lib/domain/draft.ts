import { type Mentionable, parseBody } from "./body.ts";
import { isOpen, type Person } from "./chat.ts";

/** A name chosen from the suggestions: `text.slice(start, end)` shows it, and `token` is what gets sent. */
type Mention = { start: number; end: number; token: string };
/** What is in the message field. People see names, and only a chosen one is a mention. */
export type Draft = { text: string; mentions: readonly Mention[] };

export const EMPTY_DRAFT: Draft = { text: "", mentions: [] };

/**
 * The draft after the field changed to `text`, with the caret where the change ended. Mentions after the change move
 * along, and one that was changed itself becomes ordinary text.
 */
export function editDraft(draft: Draft, text: string, caret: number): Draft {
  const before = draft.text;
  // What follows the caret wasn't touched. Knowing that settles which of two equal letters was typed.
  let tail = text.length - caret;
  if (tail > before.length || !before.endsWith(text.slice(caret))) tail = 0;
  const longest = Math.min(before.length, text.length) - tail;
  let head = 0;
  while (head < longest && before[head] === text[head]) head++;

  const changedUntil = before.length - tail;
  const moved = text.length - before.length;
  const mentions = draft.mentions.flatMap((mention) => {
    if (mention.end <= head) return [mention];
    if (mention.start < changedUntil) return [];
    return [{ ...mention, start: mention.start + moved, end: mention.end + moved }];
  });
  return { text, mentions };
}

/** The message as it is stored, with a token in place of every chosen name. */
export function encodeDraft({ text, mentions }: Draft): string {
  let body = "";
  let from = 0;
  for (const { start, end, token } of mentions.toSorted((a, b) => a.start - b.start)) {
    body += text.slice(from, start) + token;
    from = end;
  }
  return body + text.slice(from);
}

/** The other way round, to edit a message. Every mention keeps its token, also when its name is no longer known. */
export function decodeDraft(
  body: string,
  people: ReadonlyMap<string, Person>,
  channels: readonly Mentionable[],
): Draft {
  let text = "";
  const mentions: Mention[] = [];
  for (const token of body.split(/(<[@#][\w-]+>)/)) {
    const [part] = parseBody(token, people, channels);
    if (!part) continue;
    const start = text.length;
    text += part.type === "text" ? part.text : `${part.type === "person" ? "@" : "#"}${part.name}`;
    if (part.type !== "text") mentions.push({ start, end: text.length, token });
  }
  return { text, mentions };
}

/** The "@fra" being typed: where it starts, and what comes after the sign. */
export type Search = { sign: "@" | "#"; start: number; query: string };

export function findSearch({ text, mentions }: Draft, caret: number): Search | null {
  // Names have spaces in them, so the search goes on until nothing matches any more.
  const [, sign, query] = /(?:^|[\s([{"'])([@#])((?:[^\s@#][^\n@#]{0,40})?)$/.exec(text.slice(0, caret)) ?? [];
  if (sign === undefined || query === undefined) return null;
  const start = caret - query.length - 1;
  if (mentions.some((mention) => start < mention.end && mention.start < caret)) return null;
  return { sign: sign as Search["sign"], start, query };
}

export type Suggestion = { id: string; name: string; token: string; person?: Person; isPrivate?: boolean };

export function pickSuggestion(draft: Draft, search: Search, { name, token }: Suggestion) {
  const label = `${search.sign}${name}`;
  const searched = search.start + 1 + search.query.length;
  const rest = draft.text.slice(searched);
  const space = rest.startsWith(" ") ? "" : " ";
  const text = draft.text.slice(0, search.start) + label + space + rest;
  const end = search.start + label.length;
  const { mentions } = editDraft(draft, text, end + space.length);
  return { draft: { text, mentions: [...mentions, { start: search.start, end, token }] }, caret: end + 1 };
}

/** Few enough to fit above a phone's keyboard without scrolling. Another letter narrows them down. */
const MAX_SUGGESTIONS = 5;
export const plain = (text: string) => text.normalize("NFD").replace(/\p{M}/gu, "").replaceAll("’", "'").toLowerCase();

/**
 * People come only from the channel's own members, so a private channel's suggestions stay among them. Channels are
 * the ones the viewer may know of. Names that start with what was typed come first.
 */
export function suggest({ sign, query }: Search, { people, memberIds, viewerId, channels }: SuggestFrom): Suggestion[] {
  const all: Suggestion[] =
    sign === "@"
      ? memberIds.flatMap((id) => {
          const person = id === viewerId ? undefined : people.get(id);
          return person ? [{ id, name: person.name, token: `<@${id}>`, person }] : [];
        })
      : channels.filter(isOpen).map(({ id, name, isPrivate }) => ({ id, name, token: `<#${id}>`, isPrivate }));
  const wanted = plain(query);
  const rank = (name: string) => {
    if (plain(name).startsWith(wanted)) return 0;
    return plain(name)
      .split(/[\s-]+/)
      .some((word) => word.startsWith(wanted))
      ? 1
      : 2;
  };
  return all
    .map((item) => ({ item, rank: rank(item.name) }))
    .filter((entry) => entry.rank < 2)
    .toSorted((a, b) => a.rank - b.rank || a.item.name.localeCompare(b.item.name))
    .slice(0, MAX_SUGGESTIONS)
    .map(({ item }) => item);
}

export type SuggestFrom = {
  people: ReadonlyMap<string, Person>;
  memberIds: readonly string[];
  viewerId: string;
  channels: readonly Mentionable[];
};
