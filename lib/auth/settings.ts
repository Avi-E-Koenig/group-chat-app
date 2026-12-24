import { readProviderKeys } from "./providers.ts";
import { readSenderSettings } from "./sender.ts";

const MIN_SECRET = 32;

type Env = Record<string, string | undefined>;

/** Names what is missing or wrong, and never says what the values are. */
export function readAuthSettings(env: Env) {
  const { AUTH_DATABASE_URL, BETTER_AUTH_SECRET, VERCEL_ENV, VERCEL_URL, VERCEL_BRANCH_URL } = env;
  // Previews have no fixed address, so they use the ones Vercel gives the deployment and its branch. Anywhere else,
  // guessing would hide a missing setting, and sign-in would fail on the real address.
  const ownUrl = VERCEL_ENV === "preview" && VERCEL_URL ? `https://${VERCEL_URL}` : undefined;
  const baseURL = env.BETTER_AUTH_URL || ownUrl;

  if (!AUTH_DATABASE_URL || !BETTER_AUTH_SECRET || !baseURL) {
    const missing = [
      !AUTH_DATABASE_URL && "AUTH_DATABASE_URL",
      !BETTER_AUTH_SECRET && "BETTER_AUTH_SECRET",
      !baseURL && "BETTER_AUTH_URL",
    ];
    throw new Error(`Sign-in isn't set up. Missing: ${missing.filter(Boolean).join(", ")}`);
  }
  if (BETTER_AUTH_SECRET.length < MIN_SECRET) {
    throw new Error(`Sign-in isn't set up. BETTER_AUTH_SECRET needs at least ${MIN_SECRET} characters`);
  }
  const sender = readSenderSettings(env);
  return {
    databaseUrl: AUTH_DATABASE_URL,
    secret: BETTER_AUTH_SECRET,
    baseURL,
    trustedOrigins: VERCEL_BRANCH_URL ? [`https://${VERCEL_BRANCH_URL}`] : [],
    sender,
    alertEmail: env.ALERT_EMAIL || null,
    providers: readProviderKeys(env),
    // Without the emailed link nobody could finish signing up.
    signUpOpen: env.SIGN_UP_OPEN === "true" && sender !== null,
  };
}
