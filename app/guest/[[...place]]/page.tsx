import type { Metadata } from "next";
import Link from "next/link";
import { Suspense } from "react";
import { GuestApp, PreloadClubs } from "../guest-app";

export const metadata: Metadata = {
  title: "Look around · Usuals",
  description: "Drop in on four clubs’ chats. No account needed, and nothing you do is saved.",
};

export default function GuestPage() {
  return (
    <div data-club="neutral" className="flex h-dvh flex-col bg-ground text-ink">
      <PreloadClubs />
      <aside
        aria-label="Guest mode"
        className="flex items-center justify-between gap-4 bg-shell px-4 py-2 text-sm text-shell-text [--focus-color:white]"
      >
        <p>You’re looking around as a guest. Nothing you do is saved.</p>
        <Link
          href="/sign-up"
          className="focus-ring flex min-h-11 shrink-0 items-center rounded-sm bg-white px-3.5 text-sm-strong text-shell tablet:min-h-9"
        >
          Sign up
        </Link>
      </aside>
      <Suspense>
        <GuestApp />
      </Suspense>
    </div>
  );
}
