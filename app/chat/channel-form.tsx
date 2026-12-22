"use client";

import { Hash, Lock } from "lucide-react";
import { type FormEvent, useState } from "react";
import { Button } from "@/app/ui/button";
import { Field } from "@/app/ui/field";
import {
  type ChannelDetails,
  type ChannelEntry,
  MAX_CHANNEL_NAME,
  MAX_TOPIC,
  parseChannelDetails,
  REFUSALS,
} from "@/lib/domain/club";

type Values = ChannelDetails & { isPrivate: boolean };

type Props = {
  /** Without it, this is a new channel, and they choose who can see it. */
  initial?: Values;
  submit: string;
  busy: string;
  onSubmit: (details: Values) => Promise<ChannelEntry | null>;
  onDone: (channelId: string) => void;
  onCancel: () => void;
};

export function ChannelForm({ initial, submit, busy, onSubmit, onDone, onCancel }: Props) {
  const [values, setValues] = useState<Values>(initial ?? { name: "", topic: "", isPrivate: false });
  const [state, setState] = useState<{ busy: boolean; error: string | null }>({ busy: false, error: null });

  async function send(event: FormEvent) {
    event.preventDefault();
    if (state.busy) return;
    const checked = parseChannelDetails(values);
    if (!checked) {
      return setState({ busy: false, error: "Use letters, numbers and hyphens for the name, like kit-swap." });
    }
    setState({ busy: true, error: null });
    const entry = await onSubmit({ ...checked, isPrivate: values.isPrivate });
    if (entry && "channelId" in entry) return onDone(entry.channelId);
    setState({ busy: false, error: entry ? REFUSALS[entry.refusal] : "We couldn’t confirm that. Try again." });
  }

  return (
    <form onSubmit={send} className="flex flex-col gap-5 pt-4">
      <Field
        label="Name"
        name="channel-name"
        required
        autoComplete="off"
        // Room for a "#" and spaces, which are tidied up.
        maxLength={MAX_CHANNEL_NAME + 5}
        value={values.name}
        onChange={(event) => setValues({ ...values, name: event.target.value })}
      />
      <Field
        label="Topic"
        name="channel-topic"
        autoComplete="off"
        maxLength={MAX_TOPIC}
        hint="Optional. What belongs in here."
        value={values.topic}
        onChange={(event) => setValues({ ...values, topic: event.target.value })}
      />
      {!initial && (
        <fieldset className="flex flex-col gap-2">
          <legend className="pb-2 text-sm-strong">Who can see it?</legend>
          {[
            { isPrivate: false, Icon: Hash, title: "Public", text: "Everyone in the club can find and join it." },
            { isPrivate: true, Icon: Lock, title: "Private", text: "Only people who are added know that it exists." },
          ].map(({ isPrivate, Icon, title, text }) => (
            <label
              key={title}
              className="flex cursor-pointer items-start gap-3 rounded-md border border-rule-control p-3 outline-offset-2 outline-club-ink has-checked:border-club-ink has-checked:bg-card has-focus-visible:outline-2"
            >
              <input
                type="radio"
                name="visibility"
                checked={values.isPrivate === isPrivate}
                onChange={() => setValues({ ...values, isPrivate })}
                className="mt-1 size-4 accent-club-ink outline-none"
              />
              <span className="flex flex-col">
                <span className="flex items-center gap-1.5 text-sm-strong">
                  <Icon aria-hidden size={14} strokeWidth={2.25} />
                  {title}
                </span>
                <span className="text-sm text-ink-2">{text}</span>
              </span>
            </label>
          ))}
          <p className="text-xs text-ink-2">This can’t be changed later.</p>
        </fieldset>
      )}
      {state.error && (
        <p role="alert" className="text-sm text-danger">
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
