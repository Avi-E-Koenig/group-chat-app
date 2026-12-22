import type { Person } from "@/lib/domain/chat";

/** The dot is decoration: say "online" in words nearby, or color would be the only difference. */
export function Avatar({ person, online, className = "size-8 tablet:size-10" }: AvatarProps) {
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
      {online && (
        <span className="absolute -right-0.5 -bottom-0.5 size-2.5 rounded-full bg-presence ring-2 ring-ground" />
      )}
    </span>
  );
}

type AvatarProps = { person: Person; online?: boolean; className?: string };
