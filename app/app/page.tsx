import type { Metadata } from "next";
import { eq } from "drizzle-orm";
import { Suspense } from "react";
import { requireUserId } from "@/lib/auth";
import { withUser } from "@/lib/db";
import { readClub } from "@/lib/db/clubs";
import { profiles } from "@/lib/db/schema";
import { MemberApp } from "./member-app";
import { SignOut } from "./sign-out";

export const metadata: Metadata = { title: "Your club · Usuals" };

export default function AppPage() {
  return (
    <div data-club="neutral" className="flex h-dvh flex-col bg-ground text-ink">
      <Suspense fallback={<p className="p-8 text-base text-ink-2">Opening the clubhouse…</p>}>
        <YourClub />
      </Suspense>
    </div>
  );
}

async function YourClub() {
  const userId = await requireUserId();
  const { viewer, home } = await withUser(userId, async (tx) => {
    const [viewer] = await tx
      .select({ id: profiles.id, name: profiles.displayName, avatarSeed: profiles.avatarSeed })
      .from(profiles)
      .where(eq(profiles.id, userId));
    return { viewer: viewer!, home: await readClub(tx) };
  });
  if (home) return <MemberApp viewer={viewer} club={home.club} people={home.people} />;
  return (
    <main className="flex flex-col items-start gap-6 px-4 py-12">
      <h1 className="font-display text-display-lg">Your clubs</h1>
      <p className="text-base">Signed in as {viewer.name}. You’re not in a club yet.</p>
      <SignOut />
    </main>
  );
}
