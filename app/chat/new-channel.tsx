"use client";

import { Plus } from "lucide-react";
import { useState } from "react";
import { Dialog } from "@/app/ui/dialog";
import type { ClubsStore } from "@/lib/source/clubs";
import { ChannelForm } from "./channel-form";

type Props = { clubId: string; clubs: ClubsStore; onCreated: (channelId: string) => void };

export function NewChannel({ clubId, clubs, onCreated }: Props) {
  const [open, setOpen] = useState(false);
  return (
    <>
      <button
        type="button"
        aria-label="New channel"
        title="New channel"
        onClick={() => setOpen(true)}
        className="focus-ring -my-2 grid size-11 place-items-center rounded-sm text-on-club tablet:size-8"
      >
        <Plus aria-hidden size={18} strokeWidth={1.75} />
      </button>
      {open && (
        <Dialog title="New channel" onClose={() => setOpen(false)}>
          {(close) => (
            <ChannelForm
              submit="Create channel"
              busy="Creating…"
              onSubmit={(details) => clubs.createChannel(clubId, details)}
              onDone={(channelId) => {
                close();
                onCreated(channelId);
              }}
              onCancel={close}
            />
          )}
        </Dialog>
      )}
    </>
  );
}
