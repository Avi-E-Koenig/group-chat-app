import { countLabel } from "@/lib/domain/chat";

export function CountBadge({ count }: { count: number }) {
  return (
    <span className="inline-grid h-5 min-w-6 place-items-center rounded-full bg-accent px-1.5 text-xs-strong text-on-accent">
      {countLabel(count)}
    </span>
  );
}
