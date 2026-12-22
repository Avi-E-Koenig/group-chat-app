"use client";

import { useEffect, useRef } from "react";
import { linkTo } from "@/app/chat/place";
import type { Person } from "@/lib/domain/chat";
import type { ProfileDetails } from "@/lib/domain/profile";
import { ProfileForm } from "./profile-form";
import { SignOut } from "./sign-out";

type Props = { viewer: Person; email: string; onSave: (details: ProfileDetails) => Promise<boolean> };

/** Outside any club, so it keeps the neutral colors around it. */
export function Settings({ viewer, email, onSave }: Props) {
  const heading = useRef<HTMLHeadingElement>(null);
  useEffect(() => {
    const before = document.title;
    document.title = "Settings · Usuals";
    // The link that led here is gone, and the focus with it.
    heading.current?.focus();
    return () => void (document.title = before);
  }, []);

  return (
    <main className="min-h-0 flex-1 overflow-y-auto px-4 py-8 tablet:px-8 tablet:py-10">
      <div className="flex max-w-120 flex-col gap-10">
        <div className="flex flex-col items-start gap-3">
          <a {...linkTo("/app")} className="focus-ring rounded-xs py-2 text-base underline underline-offset-4">
            Back to your clubs
          </a>
          <h1 ref={heading} tabIndex={-1} className="font-display text-display-lg outline-none">
            Settings
          </h1>
        </div>
        <section className="flex flex-col gap-5">
          <h2 className="font-display text-display-md">Your profile</h2>
          <ProfileForm viewer={viewer} onSave={onSave} />
        </section>
        <section className="flex flex-col items-start gap-5 border-t border-rule pt-8">
          <h2 className="font-display text-display-md">Your account</h2>
          <dl className="flex max-w-full flex-col gap-2">
            <dt className="text-sm-strong">Email</dt>
            <dd className="text-base wrap-anywhere text-ink-2">{email}</dd>
          </dl>
          <a href="/forgot-password" className="focus-ring rounded-xs py-2 text-base underline underline-offset-4">
            Choose a new password
          </a>
          <SignOut />
        </section>
      </div>
    </main>
  );
}
