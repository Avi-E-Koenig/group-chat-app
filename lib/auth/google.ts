import type { BetterAuthOptions } from "better-auth";
import { MAX_NAME } from "./rules.ts";

/** What the Google sign-in needs, or null when it is off. */
export type GoogleKeys = { clientId: string; clientSecret: string };

/** On only with both keys. Ask while answering a request: a production build sees "[SENSITIVE]" in their place. */
export function readGoogleKeys(env: Record<string, string | undefined>): GoogleKeys | null {
  const { GOOGLE_CLIENT_ID: clientId, GOOGLE_CLIENT_SECRET: clientSecret } = env;
  return clientId && clientSecret ? { clientId, clientSecret } : null;
}

/** Cuts a name to what a profile takes. Never falls back to the email address, which clubs don't get to see. */
export function nameFrom(given: unknown): string {
  let name = "";
  for (const character of typeof given === "string" ? given.trim() : "") {
    if (name.length + character.length > MAX_NAME) break;
    name += character;
  }
  return name.trim() || "New member";
}

export function googleProvider(
  keys: GoogleKeys,
  { signUpOpen }: { signUpOpen: boolean },
): NonNullable<BetterAuthOptions["socialProviders"]>["google"] {
  return {
    ...keys,
    disableSignUp: !signUpOpen,
    // Only through Google's page and back. This would take a token straight from anyone's own request.
    disableIdTokenSignIn: true,
    // Otherwise Google signs the last person in again without asking, also on a shared computer.
    prompt: "select_account",
    includeGrantedScopes: false,
    mapProfileToUser: ({ name, email, email_verified: confirmed }) => ({
      name: nameFrom(name),
      // Without an address Better Auth stops here, before it looks for an account or makes one.
      email: confirmed === true ? email : undefined,
      image: undefined,
    }),
  };
}
