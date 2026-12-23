import type { Person } from "@/lib/domain/chat";
import type { PresenceState } from "@/lib/source/presence";

/**
 * A dot for online, a ring for away. Say it in words nearby as well, or the shape would be all there is.
 * `--edge` is the color behind the avatar, and `--away` the ring's color where `ink-3` can't be seen.
 */
export function Avatar({ person, state, className = "size-8 tablet:size-10" }: AvatarProps) {
  return (
    <span className={`relative block shrink-0 ${className}`}>
      {/* eslint-disable-next-line @next/next/no-img-element -- a small SVG has nothing to optimize */}
      <img
        src={`/avatars/${encodeURIComponent(person.avatarSeed)}`}
        alt=""
        width={40}
        height={40}
        className="size-full rounded-md bg-card"
      />
      {state && (
        <span
          data-presence={state}
          className={`absolute -right-0.5 -bottom-0.5 size-2.5 rounded-full ring-2 ring-(--edge,var(--ground)) ${
            state === "online" ? "bg-presence" : "border-2 border-(--away,var(--ink-3)) bg-(--edge,var(--ground))"
          }`}
        />
      )}
    </span>
  );
}

type AvatarProps = { person: Person; state?: PresenceState; className?: string };
