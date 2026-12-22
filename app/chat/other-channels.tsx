"use client";

import { useState } from "react";
import type { ListedChannel } from "@/lib/domain/chat";
import { REFUSALS } from "@/lib/domain/club";
import type { ChatSource } from "@/lib/source/chat-source";

type Props = { source: ChatSource; channels: ListedChannel[]; onJoined: (channelId: string) => void };

/** Public channels they haven't joined. */
export function OtherChannels({ source, channels, onJoined }: Props) {
  const [joining, setJoining] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  async function join(channelId: string) {
    if (joining) return;
    setJoining(channelId);
    setError(null);
    const entry = await source.clubs.addToChannel(channelId, source.viewerId);
    setJoining(null);
    if (entry && "channelId" in entry) onJoined(channelId);
    else setError(entry ? REFUSALS[entry.refusal] : "That didn’t work. Try again.");
  }

  if (channels.length === 0 && !error) return null;
  return (
    <div>
      <h2 className="px-2.5 pb-2 font-display text-display-2xs uppercase">More channels</h2>
      <ul className="flex flex-col gap-1">
        {channels.map(({ id, name, topic, members }) => (
          <li key={id} className="flex min-h-11 items-center gap-2 pl-2.5 tablet:min-h-9" title={topic}>
            <span aria-hidden className="w-4 text-center">
              #
            </span>
            <span className="min-w-0 flex-1">
              <span className="block truncate text-sm text-on-club">{name}</span>
              <span className="block text-xs">
                {members} {members === 1 ? "member" : "members"}
              </span>
            </span>
            <button
              type="button"
              aria-label={`Join ${name}`}
              aria-disabled={joining === id}
              onClick={() => join(id)}
              className="focus-ring min-h-11 rounded-sm bg-club-active px-3 text-sm-strong text-on-club tablet:min-h-8"
            >
              {joining === id ? "Joining…" : "Join"}
            </button>
          </li>
        ))}
      </ul>
      {error && (
        <p role="alert" className="px-2.5 pt-2 text-sm text-on-club">
          {error}
        </p>
      )}
    </div>
  );
}
