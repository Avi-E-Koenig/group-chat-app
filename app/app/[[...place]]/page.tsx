import type { Metadata } from "next";
import { eq } from "drizzle-orm";
import { Suspense } from "react";
import { requireUserId } from "@/lib/auth";
import { withUser } from "@/lib/db";
import { readClubs } from "@/lib/db/clubs";
import { profiles } from "@/lib/db/schema";
import { MemberApp } from "../member-app";

export const metadata: Metadata = { title: "Your clubs · Usuals" };

export default function AppPage() {
  return (
    <div data-club="neutral" className="flex h-dvh flex-col bg-ground text-ink">
      <Suspense fallback={<p className="p-8 text-base text-ink-2">Opening the clubhouse…</p>}>
        <YourClubs />
      </Suspense>
    </div>
  );
}

async function YourClubs() {
  const userId = await requireUserId();
  const { viewer, home } = await withUser(userId, async (tx) => {
    const [viewer] = await tx
      .select({ id: profiles.id, name: profiles.displayName, avatarSeed: profiles.avatarSeed })
      .from(profiles)
      .where(eq(profiles.id, userId));
    return { viewer: viewer!, home: await readClubs(tx) };
  });
  return <MemberApp viewer={viewer} home={home} />;
}
