import { MAX_NAME } from "../auth/rules.ts";
import type { Person } from "./chat.ts";

/** What someone chooses about themselves. It is the same in every club. */
export type ProfileDetails = Pick<Person, "name" | "avatarSeed">;

/** Null for anything the form wouldn't send. The database has the last word. */
export function parseProfile(input: Record<string, unknown>): ProfileDetails | null {
  const name = typeof input.name === "string" ? input.name.trim() : "";
  const { avatarSeed } = input;
  if (!name || name.length > MAX_NAME) return null;
  if (typeof avatarSeed !== "string" || !/^[\w-]{1,64}$/.test(avatarSeed)) return null;
  return { name, avatarSeed };
}

const PAGE = 12;

/**
 * Twelve drawings to pick from, by seed, with what to call them. They follow from the person's ID, so everyone gets
 * their own, and the same ones each time. The first is the one they started with.
 */
export function drawings(personId: string, page: number): Record<string, string> {
  const numbers = Array.from({ length: PAGE }, (_, index) => page * PAGE + index);
  return Object.fromEntries(numbers.map((n) => [n === 0 ? personId : `${personId}-${n}`, `Drawing ${n + 1}`]));
}

/** Where to find the one they have. */
export function pageOf(personId: string, seed: string): number {
  const number = seed.startsWith(`${personId}-`) ? seed.slice(personId.length + 1) : "";
  return /^\d{1,6}$/.test(number) ? Math.floor(Number(number) / PAGE) : 0;
}
