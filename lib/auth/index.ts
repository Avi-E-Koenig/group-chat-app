import "server-only";
import { headers } from "next/headers";
import { redirect } from "next/navigation";
import { cache } from "react";
import { connect } from "../db/client.ts";
import { type Auth, createAuth } from "./create.ts";
import { readAuthSettings } from "./settings.ts";

let auth: Auth | undefined;

/** Built on first use, so `next build` needs no secrets. */
export function getAuth(): Auth {
  if (!auth) {
    const { databaseUrl, ...settings } = readAuthSettings(process.env);
    auth = createAuth(connect(databaseUrl).db, settings);
  }
  return auth;
}

/** The session, or null when signed out. Asks the database every time, so a session that ended is over at once. */
export const getSession = cache(async (): Promise<{ id: string; userId: string } | null> => {
  // First, because reading them is what keeps a page out of the build.
  const requestHeaders = await headers();
  const found = await getAuth().api.getSession({ headers: requestHeaders });
  return found && { id: found.session.id, userId: found.user.id };
});

/**
 * The session a request from an open page may use. The page says who it was opened by, because someone else may have
 * signed in from another tab since, and it would act as them.
 */
export async function getSessionOf(viewerId: unknown) {
  const session = await getSession();
  return session && session.userId === viewerId ? session : null;
}

/** For pages: sends signed-out visitors to sign in, and then on to `next`. */
export async function requireUserId(next?: string): Promise<string> {
  const query = next ? `?${new URLSearchParams({ next })}` : "";
  return (await getSession())?.userId ?? redirect(`/sign-in${query}`);
}
