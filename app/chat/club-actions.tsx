"use client";

import { BellOff, Pencil, UserPlus } from "lucide-react";
import Link from "next/link";
import { useRef, useState } from "react";
import { Button } from "@/app/ui/button";
import { Dialog } from "@/app/ui/dialog";
import { Field } from "@/app/ui/field";
import type { Club } from "@/lib/domain/chat";
import type { ClubsStore } from "@/lib/source/clubs";
import { ClubForm } from "./club-form";

/** Under the club's name: inviting people, muting it for oneself, and for the owner, editing the club. */
export function ClubActions({ club, clubs }: { club: Club; clubs: ClubsStore }) {
  const [open, setOpen] = useState<"invite" | "edit" | null>(null);
  const [failed, setFailed] = useState(false);
  const close = () => setOpen(null);
  const isMuted = club.isMuted ?? false;
  return (
    <div className="flex flex-wrap gap-2">
      <button type="button" onClick={() => setOpen("invite")} className={ACTION}>
        <UserPlus aria-hidden size={16} strokeWidth={1.75} />
        Invite
      </button>
      {club.role === "owner" && (
        <button type="button" onClick={() => setOpen("edit")} className={ACTION}>
          <Pencil aria-hidden size={16} strokeWidth={1.75} />
          Edit club
        </button>
      )}
      {/* The same words either way: a screen reader says whether it's pressed. */}
      <button
        type="button"
        aria-pressed={isMuted}
        aria-label="Mute club"
        title={isMuted ? "The club is muted" : "Mute club"}
        onClick={async () => {
          setFailed(false);
          setFailed(!(await clubs.setClubMuted(club.id, !isMuted)));
        }}
        className={`focus-ring grid min-h-11 min-w-11 place-items-center rounded-sm tablet:min-h-8 tablet:min-w-8 ${
          isMuted ? "bg-on-club text-club" : "bg-club-active text-on-club"
        }`}
      >
        <BellOff aria-hidden size={16} strokeWidth={1.75} />
      </button>
      {failed && (
        <p role="alert" className="w-full text-sm text-on-club">
          That didn’t get through. Try again.
        </p>
      )}
      {open === "invite" && <InviteDialog club={club} clubs={clubs} onClose={close} />}
      {open === "edit" && (
        <Dialog title="Edit club" onClose={close}>
          {(done) => (
            <div className="flex flex-col gap-3 pt-4">
              <ClubForm
                initial={club}
                submit="Save"
                busy="Saving…"
                onSubmit={async (details) => {
                  if (!(await clubs.edit(club.id, details))) return "We couldn’t confirm that it was saved. Try again.";
                  done();
                  return null;
                }}
              />
              <Button look="secondary" onClick={done}>
                Cancel
              </Button>
            </div>
          )}
        </Dialog>
      )}
    </div>
  );
}

const ACTION =
  "focus-ring flex min-h-11 items-center gap-1.5 rounded-sm bg-club-active px-3 text-sm-strong text-on-club tablet:min-h-8 tablet:px-2.5";

function InviteDialog({ club, clubs, onClose }: { club: Club; clubs: ClubsStore; onClose: () => void }) {
  const link = club.inviteCode && `${window.location.origin}/join/${club.inviteCode}`;
  const input = useRef<HTMLInputElement>(null);
  const [status, setStatus] = useState("");
  const [resetting, setResetting] = useState(false);

  async function copy() {
    try {
      await navigator.clipboard.writeText(link!);
      setStatus("Link copied.");
    } catch {
      input.current?.select();
      setStatus("Your browser didn’t allow that. The link is selected, so you can copy it.");
    }
  }

  async function reset() {
    if (resetting) return;
    setResetting(true);
    setStatus("");
    const done = await clubs.resetInvite(club.id);
    setResetting(false);
    setStatus(done ? "Here’s a new link. The old one no longer works." : "We couldn’t confirm a new link. Try again.");
  }

  if (!link) {
    return (
      <Dialog
        title={`Invite people to ${club.name}`}
        text="This is your own copy of the demo, so nobody else can come in. With an account, you can start a club and share its link."
        onClose={onClose}
      >
        {(close) => (
          <div className="flex items-center justify-end gap-4 pt-5">
            <Link href="/sign-up" className="focus-ring rounded-xs py-2 text-sm underline underline-offset-4">
              Sign up
            </Link>
            <Button onClick={close}>Close</Button>
          </div>
        )}
      </Dialog>
    );
  }
  return (
    <Dialog
      title={`Invite people to ${club.name}`}
      text="Anyone who opens this link and signs in can join. They get all the public channels."
      onClose={onClose}
    >
      {(close) => (
        <div className="flex flex-col gap-4 pt-4">
          <Field
            ref={input}
            label="Invite link"
            name="invite-link"
            readOnly
            value={link}
            onFocus={(event) => event.target.select()}
          />
          <p role="status" className="min-h-5 text-sm text-ink-2">
            {status}
          </p>
          <div className="flex flex-wrap justify-end gap-2">
            {club.role !== "member" && (
              <Button look="secondary" aria-disabled={resetting} onClick={reset} className="mr-auto">
                {resetting ? "Resetting…" : "Reset link"}
              </Button>
            )}
            <Button look="secondary" onClick={close}>
              Close
            </Button>
            <Button onClick={copy}>Copy link</Button>
          </div>
        </div>
      )}
    </Dialog>
  );
}
