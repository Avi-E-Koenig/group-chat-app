/**
 * CI runs the browser tests on two machines, and `E2E_PART` says which this is. Only the first gets the Ably key,
 * because two runs with it cut each other off (`TEST_USERS` says why). So every file with a live test belongs here, and
 * some others that make the halves about as long. The second machine takes every other file, new ones too.
 */
export const FIRST_PART = [
  "account",
  "home",
  "not-found",
  "notifications",
  "settings",
  "smoke",
  "threads",
  "two-people",
].map((name) => `${name}.spec.ts`);

/** What Playwright should run: everything, unless this is one of the two machines. */
export function filesOf(part: string | undefined) {
  const first = FIRST_PART.map((file) => `**/${file}`);
  if (!part) return {};
  if (part === "1") return { testMatch: first };
  if (part === "2") return { testIgnore: first };
  throw new Error(`E2E_PART is 1 or 2, not ${part}`);
}
