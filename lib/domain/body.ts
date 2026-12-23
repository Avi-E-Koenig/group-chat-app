import { type HiddenChannel, isOpen, type ListedChannel, type Person } from "./chat.ts";
import { photoWords, type SentPhoto } from "./photo.ts";

export type Mentionable = Pick<ListedChannel, "id" | "name" | "isPrivate"> | HiddenChannel;

export type BodyPart =
  | { type: "text"; text: string }
  | { type: "person"; name: string }
  | { type: "channel"; name: string; isPrivate: boolean };

/** Splits a message into text and mentions. A raw `<@id>` or `<#id>` token never comes out as it is. */
export function parseBody(
  body: string,
  people: ReadonlyMap<string, Person>,
  channels: readonly Mentionable[],
  /** Private channels in it that the reader isn't in. */
  hidden: readonly string[] = [],
): BodyPart[] {
  return body
    .split(/(<[@#][\w-]+>)/)
    .filter((part) => part !== "")
    .map((part): BodyPart => {
      const [, kind, id] = /^<([@#])([\w-]+)>$/.exec(part) ?? [];
      if (!id) return { type: "text", text: part };
      if (kind === "@") return { type: "person", name: people.get(id)?.name ?? "former member" };
      const channel = channels.find((candidate) => candidate.id === id);
      if (channel ? !isOpen(channel) : hidden.includes(id)) {
        return { type: "channel", name: "private channel", isPrivate: true };
      }
      if (!channel || !isOpen(channel)) return { type: "channel", name: "deleted channel", isPrivate: false };
      return { type: "channel", name: channel.name, isPrivate: channel.isPrivate };
    });
}

/** The same message as plain text, for announcing it. */
export const bodyText = (parts: BodyPart[]): string =>
  parts
    .map((part) => (part.type === "text" ? part.text : part.type === "person" ? `@${part.name}` : part.name))
    .join("");

type Said = { body: string; hiddenChannels?: string[]; photos?: readonly SentPhoto[] };

/** All that a message says, where there are only words: its text, and what its photos show. */
export function messageText(
  { body, hiddenChannels, photos }: Said,
  people: ReadonlyMap<string, Person>,
  channels: readonly Mentionable[],
): string {
  const text = bodyText(parseBody(body, people, channels, hiddenChannels));
  if (!photos?.length) return text;
  const words = photoWords(photos);
  return text ? `${text} (${words})` : words[0]!.toUpperCase() + words.slice(1);
}
