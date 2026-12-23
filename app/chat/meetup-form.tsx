"use client";

import { type FormEvent, useId, useState } from "react";
import { Button } from "@/app/ui/button";
import { Dialog } from "@/app/ui/dialog";
import { Field } from "@/app/ui/field";
import type { Club, OpenChannel } from "@/lib/domain/chat";
import {
  MAX_MEASURE,
  MAX_PLACE,
  MAX_TITLE,
  measureOf,
  type Meetup,
  MEETUP_REFUSALS,
  type MeetupDetails,
  type MeetupEntry,
  parseMeetup,
  wallTime,
} from "@/lib/domain/meetup";
import type { ChatSource } from "@/lib/source/chat-source";
import { viewerZone } from "./use-now";

type FormProps = {
  crest: string;
  initial?: Meetup;
  submit: string;
  busy: string;
  onSubmit: (details: MeetupDetails) => Promise<MeetupEntry | null>;
  onDone: () => void;
  onCancel: () => void;
};

/** For a new meet-up and for changing one. */
export function MeetupForm({ crest, initial, submit, busy, onSubmit, onDone, onCancel }: FormProps) {
  const [values, setValues] = useState(() => {
    const [date = "", time = ""] = initial?.startsLocal.split("T") ?? [];
    const { title = "", place = "", measure = "", timeZone = viewerZone() } = initial ?? {};
    return { title, place, measure, timeZone, date, time };
  });
  const [state, setState] = useState<{ busy: boolean; error: string | null }>({ busy: false, error: null });
  const errorId = useId();
  const measure = measureOf(crest);
  const [today] = useState(() => wallTime(Date.now(), values.timeZone).slice(0, 10));
  const field = (name: keyof typeof values) => ({
    name: `meetup-${name}`,
    required: true,
    autoComplete: "off",
    value: values[name],
    onChange: (event: { target: { value: string } }) => setValues({ ...values, [name]: event.target.value }),
  });

  async function send(event: FormEvent) {
    event.preventDefault();
    if (state.busy) return;
    const { date, time, ...rest } = values;
    // Some browsers add seconds.
    const details = parseMeetup({ ...rest, startsLocal: `${date}T${time.slice(0, 5)}` });
    if (!details) return setState({ busy: false, error: "Fill in every field." });
    setState({ busy: true, error: null });
    const entry = await onSubmit(details);
    if (entry && "channelId" in entry) return onDone();
    const error = entry ? MEETUP_REFUSALS[entry.refusal] : "We couldn’t confirm that. Try again.";
    setState({ busy: false, error });
  }

  return (
    <form onSubmit={send} className="flex flex-col gap-5 pt-4">
      <Field label="Title" maxLength={MAX_TITLE} hint="The route, the book, the film." {...field("title")} />
      <div className="grid grid-cols-2 gap-3">
        <Field label="Date" type="date" min={initial ? undefined : today} {...field("date")} />
        <Field label="Start time" type="time" {...field("time")} />
      </div>
      <Field label="Place" maxLength={MAX_PLACE} {...field("place")} />
      <Field label={measure.label} maxLength={MAX_MEASURE} hint={`Like “${measure.example}”.`} {...field("measure")} />
      <ZoneField value={values.timeZone} onChange={(timeZone) => setValues({ ...values, timeZone })} />
      {state.error && (
        <p id={errorId} role="alert" className="text-sm text-danger">
          {state.error}
        </p>
      )}
      <div className="flex justify-end gap-2">
        <Button look="secondary" onClick={onCancel} type="button">
          Cancel
        </Button>
        <Button type="submit" aria-disabled={state.busy}>
          {state.busy ? busy : submit}
        </Button>
      </div>
    </form>
  );
}

function ZoneField({ value, onChange }: { value: string; onChange: (zone: string) => void }) {
  const id = useId();
  const [zones] = useState(() => [...new Set([...Intl.supportedValuesOf("timeZone"), value])].toSorted());
  return (
    <div className="flex flex-col gap-2">
      <label htmlFor={id} className="text-sm-strong text-ink">
        Time zone
      </label>
      <select
        id={id}
        name="meetup-zone"
        value={value}
        onChange={(event) => onChange(event.target.value)}
        aria-describedby={`${id}-hint`}
        className="focus-ring min-h-11 w-full rounded-md border border-rule-control bg-ground px-3 text-base text-ink focus:border-club-ink"
      >
        {zones.map((zone) => (
          <option key={zone} value={zone}>
            {zone.replaceAll("_", " ")}
          </option>
        ))}
      </select>
      <p id={`${id}-hint`} className="text-xs text-ink-2">
        Where you meet. Anyone elsewhere sees their own time too.
      </p>
    </div>
  );
}

type PlanProps = {
  source: ChatSource;
  club: Club;
  channel: OpenChannel;
  /** The new one is there by now. */
  onDone: () => void;
  onClose: () => void;
};

export const PlanDialog = ({ source, club, channel, onDone, onClose }: PlanProps) => (
  <Dialog title="Plan a meet-up" onClose={onClose}>
    {(close) => (
      <MeetupForm
        crest={club.crest}
        submit="Plan it"
        busy="Planning…"
        onSubmit={(details) => source.clubs.planMeetup(channel.id, details)}
        onDone={() => {
          close();
          onDone();
        }}
        onCancel={close}
      />
    )}
  </Dialog>
);
