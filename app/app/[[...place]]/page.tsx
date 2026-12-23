import type { Metadata } from "next";
import { eq } from "drizzle-orm";
import { headers } from "next/headers";
import { Suspense } from "react";
import { getAuth, requireUserId } from "@/lib/auth";
import { withUser } from "@/lib/db";
import type { Tx } from "@/lib/db/client";
import { readClubs } from "@/lib/db/clubs";
import { profiles } from "@/lib/db/schema";
import { arePhotosOn } from "@/lib/storage";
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
  const [{ viewer, home }, email] = await Promise.all([withUser(userId, readApp(userId)), readEmail()]);
  return <MemberApp viewer={viewer} email={email} home={home} photosOn={arePhotosOn()} />;
}

const readApp = (userId: string) => async (tx: Tx) => {
  const [viewer] = await tx
    .select({ id: profiles.id, name: profiles.displayName, avatarSeed: profiles.avatarSeed })
    .from(profiles)
    .where(eq(profiles.id, userId));
  return { viewer: viewer!, home: await readClubs(tx) };
};

/** Only Better Auth has it. The app's own database role can't read that table. */
const readEmail = async () => (await getAuth().api.getSession({ headers: await headers() }))?.user.email ?? "";
