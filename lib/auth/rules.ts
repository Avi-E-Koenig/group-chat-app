/** Shared by the server and the forms, so this file imports nothing. */
export const MIN_PASSWORD = 8;
export const MAX_NAME = 60;
/** Who people can sign in with, and what to call them. */
export const PROVIDERS = { google: "Google", github: "GitHub", discord: "Discord" };
export type Provider = keyof typeof PROVIDERS;
export const providerFrom = (given: unknown): Provider | null =>
  typeof given === "string" && Object.hasOwn(PROVIDERS, given) ? (given as Provider) : null;
/** Where they come back to when it doesn't work. */
export const errorPage = (provider: Provider, invite: string | null) => withInvite(`/sign-in?from=${provider}`, invite);

/** How many emails one address gets in an hour. */
export const EMAILS_PER_HOUR = 3;

/** An invite, if that is what brought them here. Anything else is ignored: it could lead anywhere. */
export const inviteFrom = (next: unknown): string | null =>
  typeof next === "string" && /^\/join\/[\da-f]{32}$/.test(next) ? next : null;

/** Adds the invite to an address, so it survives the way through the forms and the email. */
export function withInvite(path: string, invite: string | null): string {
  if (!invite) return path;
  return `${path}${path.includes("?") ? "&" : "?"}${new URLSearchParams({ next: invite })}`;
}
