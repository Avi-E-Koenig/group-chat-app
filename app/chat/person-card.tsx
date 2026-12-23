"use client";

import { Button } from "@/app/ui/button";
import { Dialog } from "@/app/ui/dialog";
import type { Club, Person } from "@/lib/domain/chat";
import { Avatar } from "./avatar";
import { roleOf } from "./people-list";
import { presenceWord, usePresent } from "./use-presence";

type Props = {
  person: Person;
  club: Club;
  isViewer: boolean;
  onMessage: () => void;
  onClose: () => void;
};

/** Who someone is in this club, and the way to write to them. */
export function PersonCard({ person, club, isViewer, onMessage, onClose }: Props) {
  const present = usePresent();
  const word = presenceWord(present, person.id);
  return (
    <Dialog title={person.name} onClose={onClose}>
      {(close) => (
        <div className="flex flex-col gap-5 pt-4">
          <div className="flex items-center gap-3">
            <Avatar person={person} state={present.get(person.id)} className="size-16" />
            <p className="text-base text-ink-2">
              {roleOf(club, person.id) ?? "Member"} of {club.name}
              {isViewer && " · You"}
              {word && <span className="block text-sm">{word}</span>}
            </p>
          </div>
          <div className="flex justify-end gap-2">
            <Button look="secondary" onClick={close}>
              Close
            </Button>
            {!isViewer && (
              <Button
                onClick={() => {
                  close();
                  onMessage();
                }}
              >
                Message
              </Button>
            )}
          </div>
        </div>
      )}
    </Dialog>
  );
}
