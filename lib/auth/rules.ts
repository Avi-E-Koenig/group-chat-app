/** Shared by the server and the forms, so this file imports nothing. */
export const MIN_PASSWORD = 8;
export const MAX_NAME = 60;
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
