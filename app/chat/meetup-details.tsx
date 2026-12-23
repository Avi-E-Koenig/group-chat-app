"use client";

import { useState } from "react";
import { Button } from "@/app/ui/button";
import { Dialog } from "@/app/ui/dialog";
import { Field } from "@/app/ui/field";
import type { Club, OpenChannel, Person } from "@/lib/domain/chat";
import { MAX_REASON, mayManage, type Meetup, MEETUP_REFUSALS, type MeetupLook, parseReason } from "@/lib/domain/meetup";
import type { ChatSource } from "@/lib/source/chat-source";
import { type GoingAnswer, GoingButton, GoingStatus } from "./going";
import { MeetupForm } from "./meetup-form";
import { FORMER_MEMBER, PeopleList, PersonRow } from "./people-list";

type Props = {
  source: ChatSource;
  club: Club;
  channel: OpenChannel;
  people: ReadonlyMap<string, Person>;
  meetup: Meetup;
  look: MeetupLook;
  answer: GoingAnswer;
  /** It's a different one now, or canceled. */
  onDone: () => void;
  onClose: () => void;
};

/** Everything about a meet-up, and what can be done to it. From the bottom on a phone. */
export function MeetupDetails({ source, club, channel, people, meetup, look, answer, onDone, onClose }: Props) {
  const [view, setView] = useState<"details" | "edit" | "cancel">("details");
  const [isSheet] = useState(() => !window.matchMedia("(min-width: 47.5rem)").matches);
  const { viewerId, clubs } = source;
  const organizer = (meetup.organizerId && people.get(meetup.organizerId)) || FORMER_MEMBER;
  const went = look.state === "went";
  const isAhead = !went && look.state !== "canceled";
  const mayChange = isAhead && mayManage(club, channel, meetup, viewerId);
  const going = meetup.goingIds
    .toSorted((a, b) => Number(b === viewerId) - Number(a === viewerId))
    .map((id) => people.get(id) ?? { ...FORMER_MEMBER, id });
  const back = () => setView("details");

  if (view === "edit")
    return (
      <Dialog key="edit" title="Edit the meet-up" onClose={back}>
        {(close) => (
          <MeetupForm
            crest={club.crest}
            initial={meetup}
            submit="Save"
            busy="Saving…"
            onSubmit={(details) => clubs.editMeetup(meetup.id, details)}
            onDone={close}
            onCancel={close}
          />
        )}
      </Dialog>
    );
  if (view === "cancel") return <CancelDialog {...{ meetup, clubs, onDone }} onClose={back} />;

  return (
    <Dialog key="details" title={meetup.title} isSheet={isSheet} onClose={onClose}>
      {(close) => (
        <div className="flex flex-col gap-4 pt-2">
          <div className="flex flex-col gap-1 text-base text-ink-2">
            <p className="font-display text-[1rem] leading-snug font-semibold tracking-[0.02em] text-club-ink uppercase">
              {look.state === "canceled" && "Canceled: "}
              {look.day} {look.date} {look.time}
              {look.countdown && `, ${look.countdown}`}
            </p>
            {meetup.canceledReason && <p>{meetup.canceledReason}</p>}
            {look.ownTime && <p>{look.ownTime} for you</p>}
            <p>{meetup.place}</p>
            <p>{meetup.measure}</p>
            <p>Planned by {meetup.organizerId === viewerId ? "you" : organizer.name}</p>
          </div>
          {isAhead && <GoingButton answer={answer} className="min-h-12 w-full" />}
          <GoingStatus said={answer.said} />
          <h3 className="border-t border-rule pt-4 text-sm-strong">
            {meetup.goingIds.length} {went ? "went" : "going"}
          </h3>
          {going.length > 0 && (
            <PeopleList label={went ? "Went" : "Going"}>
              {going.map((person) => (
                <PersonRow key={person.id} person={person} club={club} viewerId={viewerId} online={[]} />
              ))}
            </PeopleList>
          )}
          <div className="flex flex-wrap gap-2 border-t border-rule pt-4">
            {mayChange && (
              <>
                <Button look="secondary" onClick={() => setView("edit")}>
                  Edit
                </Button>
                <Button look="danger" onClick={() => setView("cancel")}>
                  Cancel the meet-up
                </Button>
              </>
            )}
            <Button onClick={close} className="ml-auto">
              Close
            </Button>
          </div>
        </div>
      )}
    </Dialog>
  );
}

type CancelProps = Pick<Props, "meetup" | "onDone" | "onClose"> & { clubs: ChatSource["clubs"] };

function CancelDialog({ meetup, clubs, onDone, onClose }: CancelProps) {
  const [text, setText] = useState("");
  const [state, setState] = useState<{ busy: boolean; error: string | null }>({ busy: false, error: null });

  async function send(close: () => void) {
    if (state.busy) return;
    const reason = parseReason(text);
    if (!reason) return setState({ busy: false, error: "Say why, so people know." });
    setState({ busy: true, error: null });
    const entry = await clubs.cancelMeetup(meetup.id, reason);
    if (entry && "channelId" in entry) {
      close();
      return onDone();
    }
    const error = entry ? MEETUP_REFUSALS[entry.refusal] : "We couldn’t confirm that. Try again.";
    setState({ busy: false, error });
  }

  return (
    <Dialog
      key="cancel"
      title={`Cancel “${meetup.title}”?`}
      text="Everyone in the channel sees that it’s canceled, and why. This can’t be undone."
      locked={state.busy}
      onClose={onClose}
    >
      {(close) => (
        <form
          onSubmit={(event) => {
            event.preventDefault();
            void send(close);
          }}
          className="flex flex-col gap-5 pt-4"
        >
          <Field
            label="Reason"
            name="cancel-reason"
            autoComplete="off"
            maxLength={MAX_REASON}
            value={text}
            onChange={(event) => setText(event.target.value)}
          />
          {state.error && (
            <p role="alert" className="text-sm text-danger">
              {state.error}
            </p>
          )}
          <div className="flex justify-end gap-2">
            <Button look="secondary" type="button" aria-disabled={state.busy} onClick={() => !state.busy && close()}>
              Keep it
            </Button>
            <Button look="danger" type="submit" aria-disabled={state.busy}>
              {state.busy ? "Canceling…" : "Cancel the meet-up"}
            </Button>
          </div>
        </form>
      )}
    </Dialog>
  );
}
