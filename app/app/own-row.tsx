import { Avatar } from "@/app/chat/avatar";
import { linkTo, SETTINGS } from "@/app/chat/place";
import type { Person } from "@/lib/domain/chat";
import { SignOut } from "./sign-out";

/** At the foot of the channel list: who they are here, and the way into settings. */
export const OwnRow = ({ viewer }: { viewer: Person }) => (
  <div className="flex items-center justify-between gap-3 text-on-club">
    <a
      {...linkTo(`/app/${SETTINGS}`)}
      className="focus-ring flex min-h-11 min-w-0 flex-1 items-center gap-2.5 rounded-sm hover:bg-club-deep"
    >
      <Avatar person={viewer} className="size-8" />
      <span className="min-w-0">
        <span className="block truncate text-sm">
          <span className="sr-only">Signed in as </span>
          <span className="font-semibold">{viewer.name}</span>
        </span>
        <span className="block text-xs text-on-club-muted">Settings</span>
      </span>
    </a>
    <SignOut />
  </div>
);
