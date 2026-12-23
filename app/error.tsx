"use client";

import { useEffect, useRef } from "react";
import { Button } from "./ui/button";
import { PlainPage } from "./ui/plain-page";

/** Doesn't take the error itself: its message can hold what someone wrote, or how the app works inside. */
export default function ErrorPage({ retry }: { retry: () => void }) {
  const heading = useRef<HTMLHeadingElement>(null);
  // What had the focus is gone.
  useEffect(() => heading.current?.focus(), []);
  return (
    <PlainPage>
      <title>Something went wrong · Usuals</title>
      <div className="flex flex-col gap-3">
        <h1 ref={heading} tabIndex={-1} className="font-display text-display-lg text-balance outline-none">
          Something went wrong
        </h1>
        <p className="text-base text-ink-2">This page couldn’t be shown just now.</p>
      </div>
      <Button className="self-start px-5" onClick={() => retry()}>
        Try again
      </Button>
    </PlainPage>
  );
}
