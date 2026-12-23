"use client";

import { Users } from "lucide-react";
import { type RefObject, useRef, useState } from "react";
import { Button } from "@/app/ui/button";
import { ConfirmDialog } from "@/app/ui/confirm-dialog";
import { Dialog } from "@/app/ui/dialog";
import { Field } from "@/app/ui/field";
import type { Club, OpenChannel, Person } from "@/lib/domain/chat";
import { mayRemove, REFUSALS } from "@/lib/domain/club";
import type { ChatSource } from "@/lib/source/chat-source";
import { ChannelForm } from "./channel-form";
import { clubMutedText, type LevelChoice, LevelChoices, useFocusMovesOn } from "./level-control";
import { PeopleList, PersonRow, ROW_BUTTON, sortPeople } from "./people-list";

type Props = {
  source: ChatSource;
  club: Club;
  channel: OpenChannel;
  people: ReadonlyMap<string, Person>;
  /** On a phone, the bell's choices are in here. */
  choice: LevelChoice;
  button: RefObject<HTMLButtonElement | null>;
  /** They left it, or it's deleted. */
  onGone: () => void;
  onPerson: (id: string) => void;
};

type View = "details" | "add" | "edit" | "leave" | "delete" | { remove: Person };

/** Who is in the channel, and everything that can be done to it. */
export function ChannelDetails({ source, club, channel, people, choice, button, onGone, onPerson }: Props) {
  const [view, setView] = useState<View | null>(null);
  const levels = useRef<HTMLElement>(null);
  const closeButton = useRef<HTMLButtonElement>(null);
  useFocusMovesOn(levels, closeButton);
  const { clubs, viewerId } = source;
  // The sample channels don't count the guest.
  const memberIds = channel.memberIds.includes(viewerId) ? channel.memberIds : [viewerId, ...channel.memberIds];
  const members = sortPeople(
    club,
    viewerId,
    memberIds.flatMap((id) => people.get(id) ?? []),
  );
  const label = channel.isPrivate ? channel.name : `#${channel.name}`;
  const isStaff = club.role !== "member";
  const mayDelete = !channel.isMain && (isStaff || channel.createdBy === viewerId);
  const isLast = channel.isPrivate && channel.memberIds.every((id) => id === viewerId);
  const close = () => setView(null);
  const back = () => setView("details");

  return (
    <>
      <button
        ref={button}
        type="button"
        onClick={back}
        className="focus-ring flex h-11 min-w-11 shrink-0 items-center justify-center gap-1.5 rounded-md px-2 text-sm-strong hover:bg-club-active tablet:hover:bg-card"
      >
        <Users aria-hidden size={20} strokeWidth={1.75} />
        <span aria-hidden>{channel.memberIds.length}</span>
        <span className="sr-only">Channel details, {channel.memberIds.length} members</span>
      </button>

      {view === "details" && (
        <Dialog key="details" title={label} text={channel.topic || undefined} onClose={close}>
          {(done) => (
            <div className="flex flex-col gap-4 pt-4">
              <section
                ref={levels}
                aria-label="Notifications"
                className="flex flex-col gap-2 border-b border-rule pb-4 tablet:hidden"
              >
                <h3 className="text-sm-strong">Notifications</h3>
                {club.isMuted && <p className="text-sm text-ink-2">{clubMutedText(club)}</p>}
                <LevelChoices {...{ channel, choice }} />
              </section>
              <h3 className="text-sm-strong">In this channel</h3>
              <PeopleList label="Members">
                {members.map((person) => (
                  <PersonRow
                    key={person.id}
                    person={person}
                    club={club}
                    viewerId={viewerId}
                    onOpen={() => {
                      done();
                      onPerson(person.id);
                    }}
                  >
                    {person.id !== viewerId && mayRemove(club, person.id) && (
                      <button type="button" onClick={() => setView({ remove: person })} className={ROW_BUTTON}>
                        Remove<span className="sr-only"> {person.name}</span>
                      </button>
                    )}
                  </PersonRow>
                ))}
              </PeopleList>
              <div className="flex flex-wrap gap-2 border-t border-rule pt-4">
                <Button look="secondary" onClick={() => setView("add")}>
                  Add people
                </Button>
                <Button look="secondary" onClick={() => setView("edit")}>
                  Edit
                </Button>
                <Button look="secondary" onClick={() => setView("leave")}>
                  Leave
                </Button>
                {mayDelete && (
                  <Button look="danger" onClick={() => setView("delete")}>
                    Delete
                  </Button>
                )}
                <Button ref={closeButton} onClick={done} className="ml-auto">
                  Close
                </Button>
              </div>
            </div>
          )}
        </Dialog>
      )}

      {view === "add" && <AddPeople key="add" {...{ source, club, channel, people, viewerId, label }} onClose={back} />}

      {view === "edit" && (
        <Dialog key="edit" title={`Edit ${label}`} onClose={back}>
          {(done) => (
            <ChannelForm
              initial={channel}
              submit="Save"
              busy="Saving…"
              onSubmit={(details) => clubs.editChannel(channel.id, details)}
              onDone={done}
              onCancel={done}
            />
          )}
        </Dialog>
      )}

      {view === "leave" && (
        <ConfirmDialog
          key="leave"
          title={`Leave ${label}?`}
          text={
            isLast
              ? "You’re the last one in here. The channel and everything in it will be deleted for good."
              : channel.isPrivate
                ? "It’s private, so you can only come back if someone in it adds you."
                : "You can join again whenever you like."
          }
          action={isLast ? "Leave and delete it" : "Leave"}
          onConfirm={() => clubs.removeFromChannel(channel.id, viewerId)}
          onDone={onGone}
          onClose={back}
        />
      )}
      {view === "delete" && (
        <ConfirmDialog
          key="delete"
          title={`Delete ${label}?`}
          text="Every message in it is erased, for everyone. This can’t be undone."
          action="Delete the channel"
          onConfirm={() => clubs.deleteChannel(channel.id)}
          onDone={onGone}
          onClose={back}
        />
      )}
      {view !== null && typeof view === "object" && (
        <ConfirmDialog
          key="remove"
          title={`Remove ${view.remove.name}?`}
          text={
            channel.isPrivate
              ? `They lose access to ${label} at once, and only come back if someone in it adds them.`
              : `They lose access to ${label} at once. It’s public, so they can join it again.`
          }
          action="Remove"
          onConfirm={() => clubs.removeFromChannel(channel.id, view.remove.id)}
          onDone={back}
          onClose={back}
        />
      )}
    </>
  );
}

type AddPeopleProps = Omit<Props, "choice" | "button" | "onGone" | "onPerson"> & {
  viewerId: string;
  label: string;
  onClose: () => void;
};

function AddPeople({ source, club, channel, people, viewerId, label, onClose }: AddPeopleProps) {
  const [search, setSearch] = useState("");
  const [adding, setAdding] = useState<string | null>(null);
  const [status, setStatus] = useState("");
  const others = club.memberIds
    .filter((id) => id !== viewerId && !channel.memberIds.includes(id))
    .flatMap((id) => people.get(id) ?? []);
  const found = others.filter(({ name }) => name.toLowerCase().includes(search.trim().toLowerCase()));

  async function add(person: Person) {
    if (adding) return;
    setAdding(person.id);
    setStatus("");
    const entry = await source.clubs.addToChannel(channel.id, person.id);
    setAdding(null);
    if (entry && "channelId" in entry) setStatus(`${person.name} is in.`);
    else setStatus(entry ? REFUSALS[entry.refusal] : `${person.name} wasn’t added. Try again.`);
  }

  return (
    <Dialog
      title={`Add people to ${label}`}
      text={channel.isPrivate ? "They’ll see everything in here, also from before they came." : undefined}
      onClose={onClose}
    >
      {(done) => (
        <div className="flex flex-col gap-4 pt-4">
          <Field
            label="Find someone in the club"
            name="find-person"
            autoComplete="off"
            value={search}
            onChange={(event) => setSearch(event.target.value)}
          />
          {found.length > 0 ? (
            <PeopleList label="Not in here yet">
              {found.map((person) => (
                <PersonRow key={person.id} person={person} club={club} viewerId={viewerId}>
                  <button
                    type="button"
                    aria-disabled={adding === person.id}
                    onClick={() => add(person)}
                    className={ROW_BUTTON}
                  >
                    {adding === person.id ? "Adding…" : "Add"}
                    <span className="sr-only"> {person.name}</span>
                  </button>
                </PersonRow>
              ))}
            </PeopleList>
          ) : (
            <p className="text-base text-ink-2">
              {others.length === 0 ? "Everyone in the club is already in here." : "Nobody by that name."}
            </p>
          )}
          <div className="flex items-center justify-between gap-3">
            <p role="status" className="text-sm text-ink-2">
              {status}
            </p>
            <Button onClick={done}>Done</Button>
          </div>
        </div>
      )}
    </Dialog>
  );
}
