import type { Metadata } from "next";
import { eq } from "drizzle-orm";
import { Suspense } from "react";
import { requireUserId } from "@/lib/auth";
import { withUser } from "@/lib/db";
import { profiles } from "@/lib/db/schema";
import { SignOut } from "./sign-out";

export const metadata: Metadata = { title: "Your clubs · Usuals" };

export default function AppPage() {
  return (
    <main data-club="neutral" className="flex min-h-dvh flex-col items-start gap-6 bg-ground px-4 py-12 text-ink">
      <h1 className="font-display text-display-lg">Your clubs</h1>
      <Suspense fallback={<p className="text-base text-ink-2">Loading…</p>}>
        <Account />
      </Suspense>
    </main>
  );
}

async function Account() {
  const userId = await requireUserId();
  const [profile] = await withUser(userId, (tx) =>
    tx.select({ name: profiles.displayName }).from(profiles).where(eq(profiles.id, userId)),
  );
  return (
    <>
      <p className="text-base">Signed in as {profile?.name}. You’re not in a club yet.</p>
      <SignOut />
    </>
  );
}
