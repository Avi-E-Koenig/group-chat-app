import Link from "next/link";
import type { ReactNode } from "react";

/** A narrow page outside any club: the sign-in pages, and those that say something isn't there or went wrong. */
export function PlainPage({ children }: { children: ReactNode }) {
  return (
    <main data-club="neutral" className="flex min-h-dvh flex-col items-center bg-ground px-4 py-12 text-ink">
      <div className="flex w-full max-w-90 flex-col gap-8">
        <Link href="/" className="focus-ring self-start rounded-xs font-display text-display-md">
          usuals
        </Link>
        {children}
        <Link
          href="/privacy"
          className="focus-ring self-start rounded-xs text-sm text-ink-2 underline underline-offset-4"
        >
          Privacy
        </Link>
      </div>
    </main>
  );
}
