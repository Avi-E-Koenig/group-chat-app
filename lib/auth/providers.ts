import type { BetterAuthOptions } from "better-auth";
import type { GithubProfile } from "better-auth/social-providers";
import { z } from "zod";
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
 * GitHub and Discord run no addresses at all, so there `choosePassword` disconnects them instead.
 */
const isGooglesOwn = ({ email, email_verified: confirmed, hd }: GoogleProfile) =>
  confirmed === true && Boolean(hd || /@(gmail|googlemail)\.com$/i.test(email ?? ""));

/** What we read of GitHub's answers. The number is who they are, so it has to be a real one. */
const gitHubPerson = z.looseObject({ id: z.int().positive(), login: z.string(), name: z.string().nullish() });
const gitHubAddresses = z.array(z.object({ email: z.email(), primary: z.boolean(), verified: z.boolean() }));

/**
 * Who this is at GitHub, with their main address if it's confirmed there. Better Auth's own version prefers the address
 * on their public profile, and takes ones that aren't confirmed. Null when GitHub doesn't answer, or not as
 * expected: that says nothing about the address.
 */
async function askGitHub(token: string | undefined) {
  const get = async (path: string): Promise<unknown> => {
    const response = await fetch(`https://api.github.com${path}`, {
      headers: { accept: "application/vnd.github+json", authorization: `Bearer ${token}`, "user-agent": "Usuals" },
      signal: AbortSignal.timeout(10_000),
    });
    if (!response.ok) throw new Error(`GitHub answered ${response.status}`);
    return response.json();
  };
  try {
    const [person, addresses] = await Promise.all([get("/user"), get("/user/emails")]);
    const main = gitHubAddresses.parse(addresses).find(({ primary, verified }) => primary && verified);
    return { person: gitHubPerson.parse(person), email: main?.email };
  } catch {
    return null;
  }
}

export function socialProviders(
  { google, github, discord }: ProviderKeys,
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
    ...(github && {
      github: {
        ...github,
        disableSignUp: !signUpOpen,
        prompt: "select_account",
        // Only the addresses. What we need of the profile is public.
        disableDefaultScope: true,
        scope: ["user:email"],
        getUserInfo: async ({ accessToken }) => {
          const found = await askGitHub(accessToken);
          if (!found) return null;
          const { person: them, email } = found;
          return {
            user: { ...person(them.name || them.login, email), emailVerified: Boolean(email) },
            data: them as GithubProfile & typeof them,
          };
        },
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
