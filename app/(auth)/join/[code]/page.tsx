import type { Metadata } from "next";
import { Suspense } from "react";
import { Crest } from "@/app/chat/crest";
import { requireUserId } from "@/lib/auth";
import { withUser } from "@/lib/db";
import { readInvite } from "@/lib/db/clubs";
import { JoinButton } from "./join-button";

export const metadata: Metadata = { title: "Join a club · Usuals", robots: { index: false }, referrer: "no-referrer" };

export default function JoinPage({ params }: PageProps<"/join/[code]">) {
  return (
    <Suspense fallback={<p className="text-base text-ink-2">Opening your invite…</p>}>
      <Invite code={params.then(({ code }) => code)} />
    </Suspense>
  );
}

async function Invite({ code: waiting }: { code: Promise<string> }) {
  const code = await waiting;
  const userId = await requireUserId(`/join/${code}`);
  const invite = await withUser(userId, (tx) => readInvite(tx, code));
  if (!invite) {
    return (
      <>
        <h1 className="font-display text-display-lg">This invite doesn’t work</h1>
        <p className="text-base text-ink-2">The link may have been replaced. Ask whoever sent it for the new one.</p>
      </>
    );
  }
  return (
    <div
      data-club={invite.colorPair}
      className="flex flex-col gap-6 rounded-lg bg-ground p-6 text-ink ring-1 ring-rule"
    >
      <span className="grid size-16 place-items-center rounded-lg bg-club text-accent">
        <Crest name={invite.crest} size={32} />
      </span>
      <div className="flex flex-col gap-1">
        <h1 className="font-display text-display-lg wrap-anywhere">{invite.name}</h1>
        <p className="text-base text-ink-2">
          {invite.members} {invite.members === 1 ? "member" : "members"}
        </p>
      </div>
      <JoinButton code={code} viewerId={userId} clubId={invite.clubId} />
    </div>
  );
}
