import type { Metadata } from "next";
import Link from "next/link";
import { PlainPage } from "./ui/plain-page";

export const metadata: Metadata = { title: "Nothing here · Usuals" };

export default function NotFound() {
  return (
    <PlainPage>
      <div className="flex flex-col gap-3">
        <h1 className="font-display text-display-lg text-balance">There’s nothing at this address</h1>
        <p className="text-base text-ink-2">The link may be old, or have a typo in it.</p>
      </div>
      <div className="flex flex-wrap items-center gap-3">
        <Link
          href="/guest"
          className="focus-ring flex min-h-11 items-center rounded-md bg-club px-5 text-sm-strong text-on-club hover:bg-club-active"
        >
          Try as guest
        </Link>
        <Link
          href="/"
          className="focus-ring flex min-h-11 items-center rounded-md border border-rule-strong px-5 text-sm-strong hover:bg-card"
        >
          Go to the start
        </Link>
      </div>
    </PlainPage>
  );
}
