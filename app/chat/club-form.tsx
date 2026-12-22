"use client";

import { type FormEvent, useState } from "react";
import { Button } from "@/app/ui/button";
import { Choices } from "@/app/ui/choices";
import { Field } from "@/app/ui/field";
import {
  type ClubDetails,
  COLOR_PAIRS,
  CRESTS,
  MAX_CLUB_DESCRIPTION,
  MAX_CLUB_NAME,
  parseClubDetails,
} from "@/lib/domain/club";
import { Crest } from "./crest";

type Props = {
  initial?: ClubDetails;
  submit: string;
  busy: string;
  /** What went wrong, or null when it worked. */
  onSubmit: (details: ClubDetails) => Promise<string | null>;
};

const EMPTY: ClubDetails = { name: "", description: "", crest: "run", colorPair: "towpath" };

/** For starting a club and for editing one. */
export function ClubForm({ initial = EMPTY, submit, busy, onSubmit }: Props) {
  const [details, setDetails] = useState(initial);
  const [state, setState] = useState<{ busy: boolean; error: string | null }>({ busy: false, error: null });
  const set = (change: Partial<ClubDetails>) => setDetails((current) => ({ ...current, ...change }));

  async function send(event: FormEvent) {
    event.preventDefault();
    if (state.busy) return;
    const checked = parseClubDetails(details);
    if (!checked) return setState({ busy: false, error: "Give the club a name." });
    setState({ busy: true, error: null });
    setState({ busy: false, error: await onSubmit(checked) });
  }

  return (
    <form onSubmit={send} className="flex w-full flex-col gap-5">
      <Field
        label="Name"
        name="club-name"
        required
        autoComplete="off"
        maxLength={MAX_CLUB_NAME}
        value={details.name}
        onChange={(event) => set({ name: event.target.value })}
      />
      <Field
        label="Description"
        name="club-description"
        autoComplete="off"
        maxLength={MAX_CLUB_DESCRIPTION}
        hint="Optional. What you do, and when."
        value={details.description}
        onChange={(event) => set({ description: event.target.value })}
      />
      <Choices legend="Crest" name="crest" options={CRESTS} value={details.crest} onChange={(crest) => set({ crest })}>
        {(crest) => <Tile crest={crest} colorPair={details.colorPair} />}
      </Choices>
      <Choices
        legend="Colors"
        name="colors"
        options={COLOR_PAIRS}
        value={details.colorPair}
        onChange={(colorPair) => set({ colorPair })}
      >
        {(colorPair) => <Tile crest={details.crest} colorPair={colorPair} />}
      </Choices>
      {state.error && (
        <p role="alert" className="text-sm text-danger">
          {state.error}
        </p>
      )}
      {/* Stays focusable while busy, so the keyboard doesn't lose its place. */}
      <Button type="submit" aria-disabled={state.busy}>
        {state.busy ? busy : submit}
      </Button>
    </form>
  );
}

const Tile = ({ crest, colorPair }: { crest: string; colorPair: string }) => (
  <span data-club={colorPair} className="grid size-11 place-items-center rounded-md bg-club text-accent">
    <Crest name={crest} size={22} />
  </span>
);
