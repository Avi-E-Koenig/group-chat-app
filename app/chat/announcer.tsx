"use client";

import { useEffect, useRef, useState } from "react";
import { bodyText, type Mentionable, parseBody } from "@/lib/domain/body";
import type { Person } from "@/lib/domain/chat";
import type { ViewMessage } from "@/lib/source/chat-source";

const GATHER_MS = 1000;

/**
 * Reads new messages out, politely and in batches. It's separate from the list, or opening a channel would
 * read out its whole history.
 */
export function Announcer({ view, viewerId, people, channels }: AnnouncerProps) {
  const [spoken, setSpoken] = useState({ id: 0, text: "" });
  const known = useRef<Map<string, ViewMessage["state"]> | null>(null);
  const waiting = useRef<string[]>([]);
  const timer = useRef<ReturnType<typeof setTimeout>>(undefined);

  // The same goes for what was read out last: a screen reader can still find it.
  if (view.status !== "ready" && spoken.text) setSpoken({ id: spoken.id + 1, text: "" });

  useEffect(() => {
    if (view.status !== "ready") {
      // Whatever was about to be read out may no longer be theirs to hear.
      clearTimeout(timer.current);
      timer.current = undefined;
      waiting.current = [];
      known.current = null;
      return;
    }
    const seen = known.current;
    known.current = new Map(view.messages.map(({ key, state }) => [key, state]));
    if (!seen) return;
    // Older messages load above the ones that were there, and aren't news.
    const from = Math.max(
      0,
      view.messages.findIndex(({ key }) => seen.has(key)),
    );
    for (const message of view.messages.slice(from)) {
      if (message.deleted) continue;
      const text = bodyText(parseBody(message.body, people, channels, message.hiddenChannels));
      if (message.state === "failed" && seen.get(message.key) !== "failed") waiting.current.push(`Not sent: ${text}`);
      if (seen.has(message.key) || message.authorId === viewerId) continue;
      waiting.current.push(`${people.get(message.authorId)?.name ?? "Former member"}: ${text}`);
    }
    if (waiting.current.length === 0) return;
    timer.current ??= setTimeout(() => {
      const [first, ...more] = waiting.current;
      waiting.current = [];
      timer.current = undefined;
      setSpoken(({ id }) => ({ id: id + 1, text: more.length === 0 ? first! : `${more.length + 1} new messages` }));
    }, GATHER_MS);
  }, [view, viewerId, people, channels]);

  useEffect(
    () => () => {
      clearTimeout(timer.current);
      timer.current = undefined;
    },
    [],
  );

  return (
    <div aria-live="polite" className="sr-only">
      {/* A new element each time, or the same words twice in a row would be silent. */}
      <p key={spoken.id}>{spoken.text}</p>
    </div>
  );
}

type AnnouncerProps = {
  view: { status: string; messages: ViewMessage[] };
  viewerId: string;
  people: ReadonlyMap<string, Person>;
  channels: readonly Mentionable[];
};
