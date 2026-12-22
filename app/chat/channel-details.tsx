"use client";

import { Users } from "lucide-react";
import { type ReactNode, useState } from "react";
import { Button } from "@/app/ui/button";
import { Dialog } from "@/app/ui/dialog";
import { Field } from "@/app/ui/field";
import type { Club, OpenChannel, Person } from "@/lib/domain/chat";
import { REFUSALS } from "@/lib/domain/club";
import type { ChatSource } from "@/lib/source/chat-source";
import { Avatar } from "./avatar";
import { ChannelForm } from "./channel-form";

type Props = {
  source: ChatSource;
  club: Club;
  channel: OpenChannel;
  people: ReadonlyMap<string, Person>;
  online: string[];
  /** They left it, or it's deleted. */
  onGone: () => void;
};

type View = "details" | "add" | "edit" | "leave" | "delete" | { remove: Person };

/** Who is in the channel, and everything that can be done to it. */
export function ChannelDetails({ source, club, channel, people, online, onGone }: Props) {
  const [view, setView] = useState<View | null>(null);
  const { clubs, viewerId } = source;
  // The sample channels don't count the guest.
  const memberIds = channel.memberIds.includes(viewerId) ? channel.memberIds : [viewerId, ...channel.memberIds];
  const members = memberIds.flatMap((id) => people.get(id) ?? []);
  const label = channel.isPrivate ? channel.name : `#${channel.name}`;
  const isStaff = club.role !== "member";
  const mayDelete = !channel.isMain && (isStaff || channel.createdBy === viewerId);
  const mayRemove = (id: string) =>
    id !== viewerId && (club.role === "owner" || (club.role === "admin" && roleOf(club, id) === null));
  const isLast = channel.isPrivate && channel.memberIds.every((id) => id === viewerId);
  const close = () => setView(null);
  const back = () => setView("details");

  return (
    <>
      <button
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
              <h3 className="text-sm-strong">In this channel</h3>
              <ul className="-mx-2 flex max-h-[40dvh] flex-col overflow-y-auto px-2" tabIndex={0} aria-label="Members">
                {members.map((person) => (
                  <PersonRow key={person.id} person={person} club={club} viewerId={viewerId} online={online}>
                    {mayRemove(person.id) && (
                      <button type="button" onClick={() => setView({ remove: person })} className={SMALL}>
                        Remove<span className="sr-only"> {person.name}</span>
                      </button>
                    )}
                  </PersonRow>
                ))}
              </ul>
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
                  <Button look="secondary" onClick={() => setView("delete")} className="text-danger">
                    Delete
                  </Button>
                )}
                <Button onClick={done} className="ml-auto">
                  Close
                </Button>
              </div>
            </div>
          )}
        </Dialog>
      )}

      {view === "add" && (
        <AddPeople key="add" {...{ source, club, channel, people, viewerId, online, label }} onClose={back} />
      )}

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
        <Confirm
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
        <Confirm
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
        <Confirm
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

const SMALL =
  "focus-ring min-h-11 shrink-0 rounded-sm border border-rule-strong bg-ground px-3 text-sm-strong hover:bg-card aria-disabled:opacity-60 tablet:min-h-8";

function roleOf(club: Club, id: string): "Owner" | "Admin" | null {
  return id === club.ownerId ? "Owner" : club.adminIds.includes(id) ? "Admin" : null;
}

type PersonRowProps = { person: Person; club: Club; viewerId: string; online: string[]; children?: ReactNode };

function PersonRow({ person, club, viewerId, online, children }: PersonRowProps) {
  const notes = [roleOf(club, person.id), online.includes(person.id) && "Online"].filter(Boolean);
  return (
    <li className="flex min-h-14 items-center gap-3 py-1">
      <Avatar person={person} online={online.includes(person.id)} />
      <span className="min-w-0 flex-1">
        <span className="block truncate text-sm-strong">
          {person.name}
          {person.id === viewerId && " (you)"}
        </span>
        {notes.length > 0 && <span className="block text-xs text-ink-2">{notes.join(" · ")}</span>}
      </span>
      {children}
    </li>
  );
}

type AddPeopleProps = Omit<Props, "onGone"> & { viewerId: string; label: string; onClose: () => void };

function AddPeople({ source, club, channel, people, viewerId, online, label, onClose }: AddPeopleProps) {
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
            <ul
              className="-mx-2 flex max-h-[40dvh] flex-col overflow-y-auto px-2"
              tabIndex={0}
              aria-label="Not in here yet"
            >
              {found.map((person) => (
                <PersonRow key={person.id} person={person} club={club} viewerId={viewerId} online={online}>
                  <button
                    type="button"
                    aria-disabled={adding === person.id}
                    onClick={() => add(person)}
                    className={SMALL}
                  >
                    {adding === person.id ? "Adding…" : "Add"}
                    <span className="sr-only"> {person.name}</span>
                  </button>
                </PersonRow>
              ))}
            </ul>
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

type ConfirmProps = {
  title: string;
  text: string;
  action: string;
  /** Null when it didn't work. */
  onConfirm: () => Promise<object | null>;
  onDone: () => void;
  onClose: () => void;
};

function Confirm({ title, text, action, onConfirm, onDone, onClose }: ConfirmProps) {
  const [state, setState] = useState<"asking" | "busy" | "failed">("asking");
  const busy = state === "busy";

  async function confirm() {
    if (busy) return;
    setState("busy");
    if (await onConfirm()) onDone();
    else setState("failed");
  }

  return (
    <Dialog title={title} text={text} locked={busy} onClose={onClose}>
      {(close) => (
        <>
          {state === "failed" && (
            <p role="alert" className="pt-3 text-sm text-danger">
              We couldn’t confirm that. Try again.
            </p>
          )}
          <div className="flex justify-end gap-2 pt-5">
            <Button look="secondary" aria-disabled={busy} onClick={() => !busy && close()}>
              Cancel
            </Button>
            <Button look="secondary" aria-disabled={busy} onClick={confirm} className="border-danger text-danger">
              {busy ? "One moment…" : action}
            </Button>
          </div>
        </>
      )}
    </Dialog>
  );
}
