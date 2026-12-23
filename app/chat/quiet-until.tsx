import { Moon } from "lucide-react";
import { useEffect, useState } from "react";
import type { Person } from "@/lib/domain/chat";
import { wallTime } from "@/lib/domain/meetup";
import type { ChatSource } from "@/lib/source/chat-source";
import { followQuiet } from "@/lib/source/follow-quiet";
import { useNow, viewerZone } from "./use-now";

/** Like "08:00", by the viewer's own clock, and null when they aren't quiet now. */
export function useQuietUntil({ clubs }: ChatSource, personId: string): string | null {
  const [found, setFound] = useState<{ personId: string; until: number | null } | null>(null);
  useEffect(
    () =>
      followQuiet(
        () => clubs.fetchQuietUntil(personId),
        (until) => setFound({ personId, until }),
      ),
    [clubs, personId],
  );
  const until = found?.personId === personId ? found.until : null;
  // Once it has passed there is nothing left to wait for.
  const now = useNow((now) => (until !== null && now < until ? until : null));
  return until === null || now === null || now >= until ? null : wallTime(until, viewerZone()).slice(11);
}

/** Above a conversation with someone, where a channel says who is online. */
export function QuietUntil({ source, person }: { source: ChatSource; person: Person }) {
  const until = useQuietUntil(source, person.id);
  return (
    until && (
      <p className="flex items-center gap-2 border-b border-rule px-4 py-2 text-sm text-ink-2 tablet:px-6 desktop:px-8">
        <Moon aria-hidden size={16} strokeWidth={1.75} className="shrink-0 text-club-ink" />
        <span className="min-w-0 truncate">
          <span className="font-semibold text-ink">{person.name.split(" ")[0]}</span> is quiet until {until}
        </span>
      </p>
    )
  );
}
