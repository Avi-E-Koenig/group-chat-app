/** This site's address, for links that other sites follow. The pages that hold it are made during the build. */
export function readSiteUrl(env: Record<string, string | undefined>): URL {
  // Previews have no fixed address, so they use the one Vercel gives the deployment.
  const ownUrl = env.VERCEL_URL ? `https://${env.VERCEL_URL}` : "http://localhost:3000";
  return new URL(env.BETTER_AUTH_URL || ownUrl);
}
