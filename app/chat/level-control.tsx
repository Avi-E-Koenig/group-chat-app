"use client";

import { AtSign, Bell, BellOff } from "lucide-react";
import { type RefObject, useEffect, useId, useRef, useState } from "react";
import { Button } from "@/app/ui/button";
import { Dialog } from "@/app/ui/dialog";
import type { Club, DirectMessage, OpenChannel } from "@/lib/domain/chat";
import { type Level, levelIn } from "@/lib/domain/notify";
import type { ChatSource } from "@/lib/source/chat-source";
import { TABLET } from "./use-media";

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

/** Their choice for one conversation. The bell and the channel's details show the same one. */
export function useLevelChoice(source: ChatSource, id: string) {
  const [failed, setFailed] = useState(false);
  async function choose(next: Level) {
    setFailed(false);
    setFailed(!(await source.clubs.setLevel(id, next)));
  }
  return { failed, choose, forget: () => setFailed(false) };
}
export type LevelChoice = ReturnType<typeof useLevelChoice>;

type Place = {
  club: Club;
  /** One of the two. */
  channel?: OpenChannel;
  direct?: DirectMessage;
  choice: LevelChoice;
};

export const clubMutedText = (club: Club) =>
  `${club.name} is muted, and that goes for all of its channels. What you choose here counts once it isn’t.`;

const isShown = (element: HTMLElement | null) => element !== null && element.getClientRects().length > 0;

/** When another width hides what has the focus, it moves on to `next`, which is there at any width. */
export function useFocusMovesOn(from: RefObject<HTMLElement | null>, next: RefObject<HTMLElement | null>) {
  useEffect(() => {
    const media = window.matchMedia(TABLET);
    // Noted, because the browser may have dropped the focus of what is hidden before it says that the width changed.
    let last: EventTarget | null = document.activeElement;
    const onFocus = ({ target }: FocusEvent) => (last = target);
    const onChange = () => {
      const now = document.activeElement;
      const hadFocus = from.current?.contains(last as Node | null) && (now === last || now === document.body);
      if (hadFocus && !isShown(from.current)) next.current?.focus();
    };
    document.addEventListener("focusin", onFocus);
    media.addEventListener("change", onChange);
    return () => {
      document.removeEventListener("focusin", onFocus);
      media.removeEventListener("change", onChange);
    };
  }, [from, next]);
}

export function LevelChoices({ channel, direct, choice }: Omit<Place, "club">) {
  const hintId = useId();
  const { level: own = "everything" } = (channel ?? direct)!;
  return (
    <>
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
              onChange={() => void choice.choose(value as Level)}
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
      {choice.failed && (
        <p role="alert" className="text-sm text-danger">
          That didn’t get through. Try again.
        </p>
      )}
    </>
  );
}

type Props = Place & {
  label: string;
  /** Opens the channel's details, which have the choices on a phone. */
  detailsButton: RefObject<HTMLButtonElement | null>;
};

/** In the header: what in here may interrupt them. On a phone, a channel has it in its details instead. */
export function LevelControl({ club, channel, direct, choice, label, detailsButton }: Props) {
  const [open, setOpen] = useState(false);
  const bell = useRef<HTMLButtonElement>(null);
  const level = channel ? levelIn(club, channel) : (direct?.level ?? "everything");
  const Icon = ICONS[level];
  useFocusMovesOn(bell, detailsButton);

  function reopen() {
    choice.forget();
    setOpen(true);
  }

  function retry() {
    if (isShown(bell.current)) {
      // The button that was pressed goes, and closing the dialog gives the focus back to this one.
      bell.current?.focus();
      return reopen();
    }
    choice.forget();
    detailsButton.current?.focus();
    detailsButton.current?.click();
  }

  return (
    // Without the bell it takes no room in the header, not even a gap.
    <div className={channel ? "contents tablet:relative tablet:block tablet:shrink-0" : "relative shrink-0"}>
      <button
        ref={bell}
        type="button"
        onClick={reopen}
        title={`Notifications: ${LEVELS[level]}`}
        className={`focus-ring size-11 shrink-0 place-items-center rounded-md hover:bg-club-active tablet:hover:bg-card ${
          channel ? "hidden tablet:grid" : "grid"
        }`}
      >
        <Icon aria-hidden size={20} strokeWidth={1.75} />
        <span className="sr-only">Notifications: {LEVELS[level]}</span>
      </button>
      {open && (
        <Dialog
          title={`Notifications from ${label}`}
          text={channel && club.isMuted ? clubMutedText(club) : undefined}
          onClose={() => {
            setOpen(false);
            // The screen got narrower meanwhile.
            if (!isShown(bell.current)) detailsButton.current?.focus();
          }}
        >
          {(close) => (
            <div className="flex flex-col gap-4 pt-4">
              <LevelChoices {...{ channel, direct, choice }} />
              <Button onClick={close} className="self-end">
                Done
              </Button>
            </div>
          )}
        </Dialog>
      )}
      {/* They may close the dialog before the answer comes. */}
      {choice.failed && !open && (
        <div
          role="alert"
          className={`absolute top-full z-10 flex w-64 flex-col items-start gap-2 rounded-lg bg-ground p-3 text-sm text-danger shadow-lg ring-1 ring-rule [--focus-color:var(--club-ink)] ${
            channel ? "right-2 tablet:right-0" : "right-0"
          }`}
        >
          Your choice for {label} wasn’t saved.
          <Button look="secondary" onClick={retry}>
            Try again
          </Button>
        </div>
      )}
    </div>
  );
}
