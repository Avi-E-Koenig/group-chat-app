"use client";

import { useState } from "react";
import { Button } from "@/app/ui/button";
import { ConfirmDialog } from "@/app/ui/confirm-dialog";
import { Dialog } from "@/app/ui/dialog";
import { Field } from "@/app/ui/field";
import type { Club, Person } from "@/lib/domain/chat";
import { mayRemove } from "@/lib/domain/club";
import type { ChatSource } from "@/lib/source/chat-source";
import { PeopleList, PersonRow, roleOf, ROW_BUTTON, sortPeople } from "./people-list";

type Props = {
  source: ChatSource;
  club: Club;
  people: ReadonlyMap<string, Person>;
  /** They left it, or it's deleted. */
  onGone: () => void;
  onPerson: (id: string) => void;
};

type View = "members" | "leave" | "delete" | { manage: string } | { remove: string };

/** The member count under the club's name. It opens who is in the club, what they are, and the way out. */
export function ClubMembers({ source, club, people, onGone, onPerson }: Props) {
  const [view, setView] = useState<View | null>(null);
  const { clubs, viewerId } = source;
  const count = `${club.memberIds.length} ${club.memberIds.length === 1 ? "member" : "members"}`;
  // The sample clubs don't count the guest.
  const ids = new Set([viewerId, ...club.memberIds]);
  const members = sortPeople(
    club,
    viewerId,
    [...ids].flatMap((id) => people.get(id) ?? []),
  );
  const mayManage = (id: string) => id !== viewerId && mayRemove(club, id);
  const back = () => setView("members");
  /** They may have left meanwhile, or the viewer may no longer be allowed to. Then it's the list again. */
  const find = (id: string) => (club.memberIds.includes(id) && mayManage(id) ? people.get(id) : undefined);
  const managed = view !== null && typeof view === "object" && "manage" in view ? find(view.manage) : undefined;
  const removed = view !== null && typeof view === "object" && "remove" in view ? find(view.remove) : undefined;
  const isList = view === "members" || (view !== null && typeof view === "object" && !managed && !removed);

  return (
    <>
      <button
        type="button"
        onClick={back}
        className="focus-ring -my-2 flex min-h-11 items-center rounded-xs text-sm underline decoration-1 underline-offset-4 tablet:my-0 tablet:min-h-6"
      >
        {count}
      </button>

      {isList && (
        <Dialog key="members" title={`In ${club.name}`} text={count} onClose={() => setView(null)}>
          {(close) => (
            <div className="flex flex-col gap-4 pt-4">
              <PeopleList label="Members">
                {members.map((person) => (
                  <PersonRow
                    key={person.id}
                    person={person}
                    club={club}
                    viewerId={viewerId}
                    onOpen={() => {
                      close();
                      onPerson(person.id);
                    }}
                  >
                    {mayManage(person.id) && (
                      <button type="button" onClick={() => setView({ manage: person.id })} className={ROW_BUTTON}>
                        Manage<span className="sr-only"> {person.name}</span>
                      </button>
                    )}
                  </PersonRow>
                ))}
              </PeopleList>
              <div className="flex flex-wrap justify-between gap-2 border-t border-rule pt-4">
                {club.role === "owner" ? (
                  <Button look="danger" onClick={() => setView("delete")}>
                    Delete club
                  </Button>
                ) : (
                  <Button look="secondary" onClick={() => setView("leave")}>
                    Leave club
                  </Button>
                )}
                <Button onClick={close}>Close</Button>
              </div>
            </div>
          )}
        </Dialog>
      )}

      {managed && (
        <Manage
          key="manage"
          person={managed}
          club={club}
          clubs={clubs}
          onRemove={() => setView({ remove: managed.id })}
          onClose={back}
        />
      )}
      {removed && <Remove key="remove" person={removed} club={club} clubs={clubs} onDone={back} onClose={back} />}
      {view === "leave" && (
        <ConfirmDialog
          key="leave"
          title={`Leave ${club.name}?`}
          text="You lose all its channels, and private ones don’t come back if you join again. What you wrote stays, from a “Former member”."
          action="Leave club"
          onConfirm={() => clubs.removeFromClub(club.id, viewerId, false)}
          onDone={onGone}
          onClose={back}
        />
      )}
      {view === "delete" && <DeleteClub key="delete" club={club} clubs={clubs} onDone={onGone} onClose={back} />}
    </>
  );
}

type PartProps = { club: Club; clubs: ChatSource["clubs"]; onClose: () => void };

function Manage({ person, club, clubs, onRemove, onClose }: PartProps & { person: Person; onRemove: () => void }) {
  const [state, setState] = useState({ busy: false, status: "" });
  const isAdmin = roleOf(club, person.id) === "Admin";

  async function change() {
    if (state.busy) return;
    setState({ busy: true, status: "" });
    const done = await clubs.setRole(club.id, person.id, isAdmin ? "member" : "admin");
    const status = !done
      ? "We couldn’t confirm that. Try again."
      : isAdmin
        ? `${person.name} is no longer an admin.`
        : `${person.name} is an admin now.`;
    setState({ busy: false, status });
  }

  return (
    <Dialog
      title={person.name}
      text="Admins can remove members, reset the invite link, and delete messages and channels wherever they are."
      onClose={onClose}
    >
      {(close) => (
        <div className="flex flex-col gap-4 pt-5">
          <div className="flex flex-wrap gap-2">
            {club.role === "owner" && (
              <Button look="secondary" aria-disabled={state.busy} onClick={change}>
                {isAdmin ? "Take admin role away" : "Make admin"}
              </Button>
            )}
            <Button look="danger" aria-disabled={state.busy} onClick={onRemove}>
              Remove from club
            </Button>
          </div>
          <div className="flex items-center justify-between gap-3">
            <p role="status" className="text-sm text-ink-2">
              {state.status}
            </p>
            <Button onClick={close}>Done</Button>
          </div>
        </div>
      )}
    </Dialog>
  );
}

function Remove({ person, club, clubs, onDone, onClose }: PartProps & { person: Person; onDone: () => void }) {
  const [resetLink, setResetLink] = useState(true);
  return (
    <ConfirmDialog
      title={`Remove ${person.name}?`}
      text={`They lose everything in ${club.name} at once. What they wrote stays, from a “Former member”.`}
      action="Remove"
      onConfirm={() => clubs.removeFromClub(club.id, person.id, resetLink)}
      onDone={onDone}
      onClose={onClose}
    >
      <label className="mt-4 flex min-h-11 cursor-pointer items-start gap-3">
        <input
          type="checkbox"
          checked={resetLink}
          onChange={(event) => setResetLink(event.target.checked)}
          className="focus-ring mt-1 size-4 shrink-0 accent-club-ink"
        />
        <span className="flex flex-col">
          <span className="text-sm-strong">Reset the invite link too</span>
          <span className="text-sm text-ink-2">Otherwise they can come straight back with the old one.</span>
        </span>
      </label>
    </ConfirmDialog>
  );
}

function DeleteClub({ club, clubs, onDone, onClose }: PartProps & { onDone: () => void }) {
  const [typed, setTyped] = useState("");
  return (
    <ConfirmDialog
      title={`Delete ${club.name}?`}
      text="Every channel and message in it is erased, for everyone. This can’t be undone."
      action="Delete the club"
      ready={typed.trim() === club.name.trim()}
      notReady="Type the club’s name exactly as it is."
      onConfirm={() => clubs.deleteClub(club.id)}
      onDone={onDone}
      onClose={onClose}
    >
      <div className="pt-4">
        <Field
          label={`To confirm, type “${club.name}”`}
          name="club-name-again"
          autoComplete="off"
          value={typed}
          onChange={(event) => setTyped(event.target.value)}
        />
      </div>
    </ConfirmDialog>
  );
}
