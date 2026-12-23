"use client";

import { Check } from "lucide-react";
import { useState } from "react";
import { Button } from "@/app/ui/button";
import { type Meetup, MEETUP_REFUSALS } from "@/lib/domain/meetup";
import type { ChatSource } from "@/lib/source/chat-source";

type Said = { meetupId: string; text: string; failed: boolean };

/** The viewer's own answer. The row and the details share it, so what went wrong shows wherever they are. */
export function useGoing({ clubs, viewerId }: ChatSource, meetup: Meetup | undefined) {
  const [said, setSaid] = useState<Said | null>(null);
  const isGoing = meetup?.goingIds.includes(viewerId) ?? false;

  async function toggle() {
    if (!meetup) return;
    const [on, meetupId] = [!isGoing, meetup.id];
    const count = meetup.goingIds.length + (on ? 1 : -1);
    setSaid({ meetupId, failed: false, text: `${on ? "You’re going" : "You’re not going"}. ${count} going.` });
    const entry = await clubs.setGoing(meetupId, on);
    if (entry && "channelId" in entry) return;
    const text = entry ? MEETUP_REFUSALS[entry.refusal] : "Your answer didn’t get through. Try again.";
    setSaid({ meetupId, failed: true, text });
  }
  return { isGoing, toggle, said: said?.meetupId === meetup?.id ? said : null };
}
export type GoingAnswer = ReturnType<typeof useGoing>;

/** The same words either way: a screen reader says whether it's pressed. */
export function GoingButton({ answer, className = "" }: { answer: GoingAnswer; className?: string }) {
  return (
    <Button
      look={answer.isGoing ? "primary" : "secondary"}
      aria-pressed={answer.isGoing}
      onClick={() => void answer.toggle()}
      // As wide with the tick as without.
      className={`inline-flex min-w-29 items-center justify-center gap-1.5 ${className}`}
    >
      {answer.isGoing && <Check aria-hidden className="size-4" />}
      I’m going
    </Button>
  );
}

/** Reads the new count out, and shows what went wrong. */
export function GoingStatus({ said, className = "" }: { said: Said | null; className?: string }) {
  return (
    <>
      <p role="status" className="sr-only">
        {said && !said.failed && said.text}
      </p>
      {said?.failed && (
        <p role="alert" className={`text-sm text-danger ${className}`}>
          {said.text}
        </p>
      )}
    </>
  );
}
