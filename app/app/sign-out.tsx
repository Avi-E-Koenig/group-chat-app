"use client";

import { useState } from "react";
import { Button } from "@/app/ui/button";
import { authClient } from "@/lib/auth/client";

export function SignOut() {
  const [failed, setFailed] = useState(false);

  async function signOut() {
    const { error } = await authClient.signOut().catch(() => ({ error: true }));
    if (error) return setFailed(true);
    // A full page load, so nothing from this account stays in memory.
    // eslint-disable-next-line @next/next/no-location-assign-relative-destination
    window.location.assign("/sign-in");
  }

  return (
    <div className="flex flex-col items-start gap-2">
      <Button look="secondary" onClick={signOut}>
        Sign out
      </Button>
      {failed && (
        <p role="alert" className="text-sm text-danger">
          You’re still signed in. Check your connection and try again.
        </p>
      )}
    </div>
  );
}
