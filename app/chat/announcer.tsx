"use client";

import { useEffect, useRef, useState } from "react";
import { bodyText, parseBody } from "@/lib/domain/body";
import type { Club, Person } from "@/lib/domain/chat";
import type { ChannelView } from "@/lib/source/chat-source";

const GATHER_MS = 1000;

/**
 * Reads new messages out, politely and in batches. It's separate from the list, or opening a channel would
 * read out its whole history.
 */
export function Announcer({ view, viewerId, people, channels }: AnnouncerProps) {
  const [text, setText] = useState("");
  const known = useRef<Set<string> | null>(null);
  const waiting = useRef<string[]>([]);
  const timer = useRef<ReturnType<typeof setTimeout>>(undefined);

  useEffect(() => {
    if (view.status !== "ready") return;
    const seen = known.current;
    known.current = new Set(view.messages.map(({ key }) => key));
    if (!seen) return;
    for (const message of view.messages) {
      if (seen.has(message.key) || message.authorId === viewerId) continue;
      const name = people.get(message.authorId)?.name ?? "Former member";
      waiting.current.push(`${name}: ${bodyText(parseBody(message.body, people, channels))}`);
    }
    if (waiting.current.length === 0) return;
    clearTimeout(timer.current);
    timer.current = setTimeout(() => {
      const [first, ...more] = waiting.current;
      waiting.current = [];
      setText(more.length === 0 ? first! : `${more.length + 1} new messages`);
    }, GATHER_MS);
  }, [view, viewerId, people, channels]);

  useEffect(() => () => clearTimeout(timer.current), []);

  return (
    <div aria-live="polite" className="sr-only">
      {text}
    </div>
  );
}

type AnnouncerProps = {
  view: ChannelView;
  viewerId: string;
  people: ReadonlyMap<string, Person>;
  channels: Club["channels"];
};
