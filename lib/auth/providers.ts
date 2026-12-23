import type { BetterAuthOptions } from "better-auth";
import { MAX_NAME, type Provider, PROVIDERS } from "./rules.ts";

/** The keys of each provider that is on. */
export type ProviderKeys = Partial<Record<Provider, { clientId: string; clientSecret: string }>>;

/** On only with both keys. Ask while answering a request: a production build sees "[SENSITIVE]" in their place. */
export function readProviderKeys(env: Record<string, string | undefined>): ProviderKeys {
  const keys: ProviderKeys = {};
  for (const provider of Object.keys(PROVIDERS) as Provider[]) {
    const clientId = env[`${provider.toUpperCase()}_CLIENT_ID`];
    const clientSecret = env[`${provider.toUpperCase()}_CLIENT_SECRET`];
    if (clientId && clientSecret) keys[provider] = { clientId, clientSecret };
  }
  return keys;
}

/** For the pages: which buttons to show. */
export const providersOn = () => Object.keys(readProviderKeys(process.env)) as Provider[];

/** Cuts a name to what a profile takes. Never falls back to the email address, which clubs don't get to see. */
export function nameFrom(given: unknown): string {
  let name = "";
  for (const character of typeof given === "string" ? given.trim() : "") {
    if (name.length + character.length > MAX_NAME) break;
    name += character;
  }
  return name.trim() || "New member";
}

type GoogleProfile = { email?: string; email_verified?: unknown; hd?: string };

/**
 * Whether Google itself runs this address: Gmail, or a company's Workspace (`hd`). It also calls others confirmed, but
 * that can be years ago, and the address may be someone else's by now. They'd share the account with its new owner.
 * Discord runs no addresses at all, so there `choosePassword` disconnects it instead.
 */
const isGooglesOwn = ({ email, email_verified: confirmed, hd }: GoogleProfile) =>
  confirmed === true && Boolean(hd || /@(gmail|googlemail)\.com$/i.test(email ?? ""));

export function socialProviders(
  { google, discord }: ProviderKeys,
  { signUpOpen }: { signUpOpen: boolean },
): NonNullable<BetterAuthOptions["socialProviders"]> {
  // Without an address Better Auth stops, before it looks for an account or makes one. The picture isn't kept.
  const person = (name: unknown, email: string | null | undefined) => ({
    name: nameFrom(name),
    email: email ?? undefined,
    image: undefined,
  });
  return {
    ...(google && {
      google: {
        ...google,
        disableSignUp: !signUpOpen,
        // Only through Google's page and back. This would take a token straight from anyone's own request.
        disableIdTokenSignIn: true,
        // Otherwise Google signs the last person in again without asking, also on a shared computer.
        prompt: "select_account",
        includeGrantedScopes: false,
        mapProfileToUser: (profile) => person(profile.name, isGooglesOwn(profile) ? profile.email : null),
      },
    }),
    ...(discord && {
      discord: {
        ...discord,
        disableSignUp: !signUpOpen,
        // As with Google: ask each time, and say who is signing in.
        prompt: "consent",
        mapProfileToUser: (profile) =>
          person(profile.global_name || profile.username, profile.verified === true ? profile.email : null),
      },
    }),
  };
}
