"use client";

import { type FormEvent, useState } from "react";
import { Avatar } from "@/app/chat/avatar";
import { Button } from "@/app/ui/button";
import { Choices } from "@/app/ui/choices";
import { Field } from "@/app/ui/field";
import { MAX_NAME } from "@/lib/auth/rules";
import type { Person } from "@/lib/domain/chat";
import { drawings, pageOf, parseProfile, type ProfileDetails } from "@/lib/domain/profile";

type Props = { viewer: Person; onSave: (details: ProfileDetails) => Promise<boolean> };
type State = "editing" | "busy" | "saved" | "no-name" | "failed";

const ERRORS: Partial<Record<State, string>> = {
  "no-name": "Your name can’t be empty.",
  failed: "We couldn’t confirm that. Check your connection and try again.",
};

export function ProfileForm({ viewer, onSave }: Props) {
  /** Only what they touched, so that the rest follows a change made on another device. */
  const [draft, setDraft] = useState<Partial<ProfileDetails>>({});
  const [state, setState] = useState<State>("editing");
  const [firstPage] = useState(() => pageOf(viewer.id, viewer.avatarSeed));
  const [page, setPage] = useState(firstPage);
  const { name, avatarSeed } = { ...viewer, ...draft };
  const options = drawings(viewer.id, page);
  const labels = Object.values(options);

  function set(change: Partial<ProfileDetails>) {
    setDraft((current) => ({ ...current, ...change }));
    // While it is saving, the button keeps saying so.
    setState((current) => (current === "busy" ? current : "editing"));
  }

  async function save(event: FormEvent) {
    event.preventDefault();
    if (state === "busy") return;
    const details = parseProfile({ name, avatarSeed });
    if (!details) return setState("no-name");
    setState("busy");
    const saved = await onSave(details);
    // Unless they went on typing meanwhile.
    if (saved) setDraft((current) => (current === draft ? {} : current));
    setState(saved ? "saved" : "failed");
  }

  return (
    <form onSubmit={save} className="flex flex-col gap-5">
      <div className="flex items-end gap-4">
        <Avatar person={{ ...viewer, avatarSeed }} className="size-19" />
        <div className="min-w-0 flex-1">
          <Field
            label="Name"
            name="name"
            autoComplete="name"
            required
            maxLength={MAX_NAME}
            value={name}
            onChange={(event) => set({ name: event.target.value })}
          />
        </div>
      </div>
      <Choices
        legend="Avatar"
        name="avatar"
        options={options}
        value={avatarSeed}
        onChange={(avatarSeed) => set({ avatarSeed })}
      >
        {(avatarSeed) => <Avatar person={{ ...viewer, avatarSeed }} className="size-14" />}
      </Choices>
      <Button look="secondary" type="button" className="self-start" onClick={() => setPage(page + 1)}>
        Show twelve more
      </Button>
      <p role="status" className="sr-only">
        {page !== firstPage && `${labels[0]} to ${labels.at(-1)}`}
      </p>
      <p className="text-xs text-ink-2">Everyone in your clubs sees your name and avatar.</p>
      {ERRORS[state] && (
        <p role="alert" className="text-sm text-danger">
          {ERRORS[state]}
        </p>
      )}
      <div className="flex items-center gap-4">
        <Button type="submit" aria-disabled={state === "busy"}>
          {state === "busy" ? "Saving…" : "Save"}
        </Button>
        <p role="status" className="text-sm text-ink-2">
          {state === "saved" && "Saved."}
        </p>
      </div>
    </form>
  );
}
