"use client";

import { type FormEvent, type ReactNode, useRef, useState } from "react";
import { Button } from "@/app/ui/button";
import { Field } from "@/app/ui/field";
import { ZoneField } from "@/app/ui/zone-field";
import { isOpen } from "@/lib/domain/chat";
import { parseQuietHours, type QuietHours } from "@/lib/domain/notify";
import type { ChatSource } from "@/lib/source/chat-source";
import { LEVELS } from "./level-control";
import { FORMER_MEMBER } from "./people-list";
import { useHome } from "./use-home";
import { useViewerZone } from "./use-now";

const FAILED = "We couldn’t confirm that. Check your connection and try again.";

/** Quiet hours, and everything that isn't as it was to begin with. For members and guests. */
export function NotificationSettings({ source }: { source: ChatSource }) {
  const here = useViewerZone();
  return (
    <section className="flex flex-col gap-8">
      <h2 className="font-display text-display-md">Notifications</h2>
      {/* The server can't know the zone. And what someone types into its form before the page is ready would be lost. */}
      {here && <QuietHoursForm source={source} here={here} />}
      <Exceptions source={source} />
    </section>
  );
}

function QuietHoursForm({ source, here }: { source: ChatSource; here: string }) {
  const { quietHours } = useHome(source);
  /** Only what they touched, so that the rest follows a change made on another device. */
  const [draft, setDraft] = useState<Partial<QuietHours>>({});
  const [state, setState] = useState<{ busy?: boolean; error?: string; said?: string }>({});
  const saveButton = useRef<HTMLButtonElement>(null);
  const values = { ...(quietHours ?? { starts: "22:00", ends: "08:00", timeZone: here }), ...draft };

  function set(change: Partial<QuietHours>) {
    setDraft((current) => ({ ...current, ...change }));
    setState(({ busy }) => ({ busy }));
  }

  async function save(hours: QuietHours | null, said: string) {
    if (state.busy) return;
    setState({ busy: true });
    const isSaved = await source.clubs.setQuietHours(hours);
    // Unless they went on changing it meanwhile.
    if (isSaved) setDraft((current) => (current === draft ? {} : current));
    setState(isSaved ? { said } : { error: FAILED });
  }

  /** What the form shows, once it makes sense. Null when it doesn't, and then the form says so. */
  function check(): QuietHours | null {
    // Some browsers add seconds.
    const [starts, ends] = [values.starts.slice(0, 5), values.ends.slice(0, 5)];
    const hours = parseQuietHours({ ...values, starts, ends });
    if (!hours)
      setState({
        error: starts && starts === ends ? "Choose an end that differs from the start." : "Fill in both times.",
      });
    return hours;
  }

  function submit(event: FormEvent) {
    event.preventDefault();
    const hours = check();
    if (hours) void save(hours, "Saved.");
  }

  /** For the buttons that go once they are pressed, and would take the focus with them. */
  function saveFromButton(hours: QuietHours | null, said: string) {
    saveButton.current?.focus();
    void save(hours, said);
  }

  return (
    <form onSubmit={submit} className="flex flex-col gap-5">
      <div className="flex flex-col gap-1.5">
        <h3 className="text-base-strong">Quiet hours</h3>
        <p className="text-sm text-ink-2">
          Every day in that time, counts and dots stay away and come back afterwards. Only the cancellation of a meet-up
          you’re going to still shows. While it lasts, people in your clubs see until when you’re quiet.
        </p>
      </div>
      <div className="grid grid-cols-2 gap-3">
        <Field
          label="From"
          name="quiet-from"
          type="time"
          required
          value={values.starts}
          onChange={(event) => set({ starts: event.target.value })}
        />
        <Field
          label="Until"
          name="quiet-until"
          type="time"
          required
          value={values.ends}
          onChange={(event) => set({ ends: event.target.value })}
        />
      </div>
      <ZoneField
        name="quiet-zone"
        hint="They follow this clock, wherever you are."
        value={values.timeZone}
        onChange={(timeZone) => set({ timeZone })}
      />
      {quietHours && quietHours.timeZone !== here && draft.timeZone === undefined && (
        <div className="flex flex-col items-start gap-3 rounded-md bg-card p-4">
          <p className="text-sm">
            This device is in {here.replaceAll("_", " ")}, and your quiet hours follow the clock in{" "}
            {quietHours.timeZone.replaceAll("_", " ")}.
          </p>
          <Button
            look="secondary"
            type="button"
            aria-disabled={state.busy}
            onClick={() => {
              const hours = check();
              if (hours) saveFromButton({ ...hours, timeZone: here }, `They follow ${here.replaceAll("_", " ")} now.`);
            }}
          >
            Use this device’s time zone
          </Button>
        </div>
      )}
      {state.error && (
        <p role="alert" className="text-sm text-danger">
          {state.error}
        </p>
      )}
      <div className="flex flex-wrap items-center gap-3">
        <Button ref={saveButton} type="submit" aria-disabled={state.busy}>
          {state.busy ? "Saving…" : quietHours ? "Save quiet hours" : "Turn on quiet hours"}
        </Button>
        {quietHours && (
          <Button
            look="secondary"
            type="button"
            aria-disabled={state.busy}
            onClick={() => saveFromButton(null, "Quiet hours are off.")}
          >
            Turn off
          </Button>
        )}
        <p role="status" className="text-sm text-ink-2">
          {state.said}
        </p>
      </div>
    </form>
  );
}

/** Every club, channel and conversation that isn't at "everything". */
function Exceptions({ source }: { source: ChatSource }) {
  const { clubs, people } = useHome(source);
  const [state, setState] = useState<{ said?: string; failed?: boolean }>({});
  const heading = useRef<HTMLHeadingElement>(null);
  const nameOf = (id: string | null) => (people.find((person) => person.id === id) ?? FORMER_MEMBER).name;

  const items = clubs.flatMap((club) => [
    ...(club.isMuted
      ? [
          {
            id: club.id,
            name: club.name,
            about: "The whole club is muted",
            said: `${club.name} isn’t muted any more.`,
            reset: () => source.clubs.setClubMuted(club.id, false),
          },
        ]
      : []),
    ...[
      ...club.channels.filter(isOpen).map(({ id, level, name, isPrivate }) => ({
        id,
        level,
        name: isPrivate ? name : `#${name}`,
        isStillMuted: club.isMuted,
      })),
      ...club.directMessages.map(({ id, level, personId }) => ({
        id,
        level,
        name: nameOf(personId),
        isStillMuted: false,
      })),
    ].flatMap(({ id, level, name, isStillMuted }) =>
      level && level !== "everything"
        ? [
            {
              id,
              name,
              about: `${LEVELS[level]} · ${club.name}`,
              said: `${name} is at “Everything” again.${isStillMuted ? ` ${club.name} is still muted.` : ""}`,
              reset: () => source.clubs.setLevel(id, "everything"),
            },
          ]
        : [],
    ),
  ]);

  async function reset({ said, reset }: (typeof items)[number]) {
    // Its row goes at once, and the focus with it.
    heading.current?.focus();
    setState({});
    setState((await reset()) ? { said } : { failed: true });
  }

  return (
    <div className="flex flex-col gap-3">
      <h3 ref={heading} tabIndex={-1} className="text-base-strong outline-none">
        Clubs and channels
      </h3>
      {items.length === 0 ? (
        <Note>
          Everything counts, everywhere. You can change that with the bell at the top of a channel or a direct message,
          and mute a whole club below its name.
        </Note>
      ) : (
        <>
          <Note>Everything counts, except here.</Note>
          <ul aria-label="Not at everything" className="flex flex-col">
            {items.map((item) => (
              <li key={item.id} className="flex items-center gap-3 border-t border-rule py-3">
                <span className="min-w-0 flex-1">
                  <span className="block truncate text-base-strong">{item.name}</span>
                  <span className="block truncate text-sm text-ink-2">{item.about}</span>
                </span>
                <Button look="secondary" onClick={() => void reset(item)}>
                  Reset<span className="sr-only"> {item.name}</span>
                </Button>
              </li>
            ))}
          </ul>
        </>
      )}
      <p role="status" className="text-sm text-ink-2">
        {state.said}
      </p>
      {state.failed && (
        <p role="alert" className="text-sm text-danger">
          {FAILED}
        </p>
      )}
    </div>
  );
}

const Note = ({ children }: { children: ReactNode }) => <p className="text-sm text-ink-2">{children}</p>;
