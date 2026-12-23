"use client";

import { type ReactNode, useEffect, useRef } from "react";
import { linkTo } from "./place";

/** Outside any club, so it keeps the neutral colors around it. */
export function SettingsPage({ base, children }: { base: string; children: ReactNode }) {
  const heading = useRef<HTMLHeadingElement>(null);
  useEffect(() => {
    const before = document.title;
    document.title = "Settings · Usuals";
    // The link that led here is gone, and the focus with it.
    heading.current?.focus();
    return () => void (document.title = before);
  }, []);
  return (
    <main className="relative min-h-0 flex-1 overflow-y-auto px-4 py-8 tablet:px-8 tablet:py-10">
      <div className="flex max-w-120 flex-col gap-10">
        <div className="flex flex-col items-start gap-3">
          <a {...linkTo(base)} className="focus-ring rounded-xs py-2 text-base underline underline-offset-4">
            Back to your clubs
          </a>
          <h1 ref={heading} tabIndex={-1} className="font-display text-display-lg outline-none">
            Settings
          </h1>
        </div>
        {children}
      </div>
    </main>
  );
}
