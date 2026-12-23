"use client";

import { AtSign, Bell, BellOff } from "lucide-react";
import { useId, useState } from "react";
import { Button } from "@/app/ui/button";
import { Dialog } from "@/app/ui/dialog";
import type { Club, DirectMessage, OpenChannel } from "@/lib/domain/chat";
import { type Level, levelIn } from "@/lib/domain/notify";
import type { ChatSource } from "@/lib/source/chat-source";

export const LEVELS: Record<Level, string> = {
  everything: "Everything",
  mentions: "Mentions only",
  muted: "Muted",
};
const ICONS = { everything: Bell, mentions: AtSign, muted: BellOff };
const IN_CHANNEL: Record<Level, string> = {
  everything: "Every new message counts.",
  mentions: "The name goes bold, and only mentions and replies in your threads count.",
  muted: "Only mentions of you and changes to meet-ups you’re going to get through.",
};
const IN_DIRECT: Partial<Record<Level, string>> = {
  everything: "Every new message counts.",
  muted: "New messages don’t count, unless they mention you.",
};

/** Beside the name of whatever is muted, so that it isn't told by the tone alone. */
export const MutedMark = () => (
  <BellOff role="img" aria-label="(muted)" size={14} strokeWidth={1.75} className="shrink-0" />
);

type Props = {
  source: ChatSource;
  club: Club;
  /** One of the two. */
  channel?: OpenChannel;
  direct?: DirectMessage;
  label: string;
};

/** In the header: what in here may interrupt them. */
export function LevelControl({ source, club, channel, direct, label }: Props) {
  const [open, setOpen] = useState(false);
  const [failed, setFailed] = useState(false);
  const hintId = useId();
  const { id, level: own = "everything" } = (channel ?? direct)!;
  const level = channel ? levelIn(club, channel) : own;
  const Icon = ICONS[level];
  const isClubMuted = Boolean(channel && club.isMuted);

  async function choose(next: Level) {
    setFailed(false);
    setFailed(!(await source.clubs.setLevel(id, next)));
  }

  function reopen() {
    setFailed(false);
    setOpen(true);
  }

  return (
    <div className="relative shrink-0">
      <button
        type="button"
        onClick={reopen}
        title={`Notifications: ${LEVELS[level]}`}
        className="focus-ring grid size-11 shrink-0 place-items-center rounded-md hover:bg-club-active tablet:hover:bg-card"
      >
        <Icon aria-hidden size={20} strokeWidth={1.75} />
        <span className="sr-only">Notifications: {LEVELS[level]}</span>
      </button>
      {open && (
        <Dialog
          title={`Notifications from ${label}`}
          text={
            isClubMuted
              ? `${club.name} is muted, and that goes for all of its channels. What you choose here counts once it isn’t.`
              : undefined
          }
          onClose={() => setOpen(false)}
        >
          {(close) => (
            <div className="flex flex-col gap-4 pt-4">
              <fieldset className="flex flex-col">
                <legend className="sr-only">What may interrupt you</legend>
                {Object.entries(channel ? IN_CHANNEL : IN_DIRECT).map(([value, hint]) => (
                  <label
                    key={value}
                    className="-mx-2 flex min-h-11 cursor-pointer items-start gap-3 rounded-md px-2 py-2 hover:bg-card"
                  >
                    <input
                      type="radio"
                      name={`${hintId}-level`}
                      value={value}
                      checked={value === own}
                      onChange={() => void choose(value as Level)}
                      aria-labelledby={`${hintId}-${value}`}
                      aria-describedby={`${hintId}-${value}-hint`}
                      className="focus-ring mt-1 size-4 shrink-0 accent-club-ink"
                    />
                    <span className="flex flex-col">
                      <span id={`${hintId}-${value}`} className="text-base-strong">
                        {LEVELS[value as Level]}
                      </span>
                      <span id={`${hintId}-${value}-hint`} className="text-sm text-ink-2">
                        {hint}
                      </span>
                    </span>
                  </label>
                ))}
              </fieldset>
              {failed && (
                <p role="alert" className="text-sm text-danger">
                  That didn’t get through. Try again.
                </p>
              )}
              <Button onClick={close} className="self-end">
                Done
              </Button>
            </div>
          )}
        </Dialog>
      )}
      {/* They may close the dialog before the answer comes. */}
      {failed && !open && (
        <div
          role="alert"
          className="absolute top-full right-0 z-10 flex w-64 flex-col items-start gap-2 rounded-lg bg-ground p-3 text-sm text-danger shadow-lg ring-1 ring-rule [--focus-color:var(--club-ink)]"
        >
          Your choice for {label} wasn’t saved.
          <Button look="secondary" onClick={reopen}>
            Try again
          </Button>
        </div>
      )}
    </div>
  );
}
