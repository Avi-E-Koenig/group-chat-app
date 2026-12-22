"use client";

import Link from "next/link";
import { type ComponentProps, type ReactNode, useEffect, useRef, useSyncExternalStore } from "react";
import { Button } from "@/app/ui/button";

/** What the address asks for, or null until the browser can say. */
export function useSearch(): URLSearchParams | null {
  const search = useSyncExternalStore(
    () => () => {},
    () => window.location.search,
    () => null,
  );
  return search === null ? null : new URLSearchParams(search);
}

/** The secret of an emailed link. It sits behind the "#", so it changes without a new page. */
export function useLinkToken(): string | null {
  return useSyncExternalStore(
    (onChange) => {
      window.addEventListener("hashchange", onChange);
      return () => window.removeEventListener("hashchange", onChange);
    },
    () => new URLSearchParams(window.location.hash.slice(1)).get("token"),
    () => null,
  );
}

/** What went wrong. Moving focus here makes screen readers read it out, so it needs no alert role on top. */
export function Failure({ of, children }: { of: object; children: ReactNode }) {
  const message = useRef<HTMLParagraphElement>(null);
  useEffect(() => message.current?.focus(), [of]);
  return (
    <p ref={message} tabIndex={-1} className="rounded-md bg-danger-tint p-3 text-sm text-danger">
      {children}
    </p>
  );
}

/** The heading of what replaced a form. It takes the focus, because the button that had it is gone. */
export function NextStep({ children }: { children: ReactNode }) {
  const heading = useRef<HTMLHeadingElement>(null);
  useEffect(() => heading.current?.focus(), []);
  return (
    <h1 ref={heading} tabIndex={-1} className="font-display text-display-lg outline-none">
      {children}
    </h1>
  );
}

/** Stays focusable while busy, so the keyboard doesn't lose its place. */
export function Submit({ busy, ...props }: ComponentProps<typeof Button> & { busy: boolean }) {
  return <Button type="submit" aria-disabled={busy} onClick={(event) => busy && event.preventDefault()} {...props} />;
}

export function TextLink({ href, children }: { href: string; children: ReactNode }) {
  return (
    <Link href={href} className="focus-ring rounded-xs text-club-ink underline underline-offset-4">
      {children}
    </Link>
  );
}
