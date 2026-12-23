import { hostOf } from "../domain/links.ts";

/** Every name this site has. Links to it stay plain. */
export function readOwnHosts(env: Record<string, string | undefined>): string[] {
  const site = env.BETTER_AUTH_URL && URL.canParse(env.BETTER_AUTH_URL) ? hostOf(new URL(env.BETTER_AUTH_URL)) : null;
  const names = [site, env.VERCEL_PROJECT_PRODUCTION_URL, env.VERCEL_BRANCH_URL, env.VERCEL_URL];
  return [...new Set(names.filter((name): name is string => Boolean(name)))];
}
