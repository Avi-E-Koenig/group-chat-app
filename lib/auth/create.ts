import { drizzleAdapter } from "@better-auth/drizzle-adapter";
import { betterAuth } from "better-auth";
import { APIError, createAuthMiddleware } from "better-auth/api";
import type { Database } from "../db/client.ts";
import { takeAllowance } from "./allowance.ts";
import { type GoogleKeys, googleProvider } from "./google.ts";
import { passwordLinks } from "./links.ts";
import { inviteFrom, MIN_PASSWORD, withInvite } from "./rules.ts";
import * as schema from "./schema.ts";
import type { Send } from "./sender.ts";

const before = createAuthMiddleware(async (ctx) => {
  if (ctx.path === "/sign-out") {
    // Better Auth catches a failed delete and still answers "signed out", which leaves the session usable by anyone
    // who has the cookie. Deleting it here first turns that into an error the person sees.
    const token = await ctx.getSignedCookie(ctx.context.authCookies.sessionToken.name, ctx.context.secret);
    if (token) await ctx.context.internalAdapter.deleteSession(token);
  }
  if (ctx.path === "/sign-in/social") {
    // Better Auth would also take scopes to ask for, extra parameters, or a token in place of Google's page.
    const { provider, callbackURL, errorCallbackURL, ...more } = ctx.body ?? {};
    const invite = inviteFrom(callbackURL);
    const expected = callbackURL === (invite ?? "/app") && errorCallbackURL === withInvite("/sign-in", invite);
    if (typeof provider !== "string" || !expected || Object.keys(more).length > 0) {
      throw new APIError("BAD_REQUEST", { code: "UNEXPECTED_REQUEST", message: "That didn’t work. Try again." });
    }
  }
});

/** Without the details: a failed query comes with its values, which can be an address or a name. */
function log(level: string, message: string, ...details: unknown[]) {
  const reasons = details.map((detail) => {
    const { code, name, cause } = (detail ?? {}) as { code?: unknown; name?: unknown; cause?: { code?: unknown } };
    return detail instanceof Error ? (cause?.code ?? code ?? name) : undefined;
  });
  console[level === "error" ? "error" : "warn"]("Better Auth:", message, ...reasons.filter(Boolean));
}

/** Longer than any sign-in takes. */
const JUST_NOW_MS = 5 * 60 * 1000;

const after = createAuthMiddleware(async (ctx) => {
  const signedIn = ctx.path === "/sign-in/email" && ctx.context.newSession;
  if (!signedIn) return;
  // They may have chosen a new password while the old one was being checked. That ended all sessions but this one.
  const { internalAdapter, password } = ctx.context;
  const credential = await internalAdapter.findCredentialAccount(signedIn.user.id);
  if (credential && credential.updatedAt.getTime() < Date.now() - JUST_NOW_MS) return;
  const given = String(ctx.body?.password);
  if (credential?.password && (await password.verify({ hash: credential.password, password: given }))) return;
  await internalAdapter.deleteSession(signedIn.session.token);
  throw new APIError("UNAUTHORIZED", { code: "INVALID_EMAIL_OR_PASSWORD", message: "Invalid email or password" });
});

/** Takes its settings as arguments so the tests can run the real thing against their own database. */
export function createAuth(
  db: Database,
  config: {
    baseURL: string;
    trustedOrigins?: string[];
    secret: string;
    signUpOpen: boolean;
    /** Leave it out and there is no signing in with Google. */
    google?: GoogleKeys | null;
    /** Leave it out and no email is sent, which also closes sign-up. */
    send?: Send | null;
    /** Runs work after the answer. */
    later?: (work: () => Promise<void>) => void;
  },
) {
  return betterAuth({
    appName: "Usuals",
    baseURL: config.baseURL,
    trustedOrigins: config.trustedOrigins,
    secret: config.secret,
    database: drizzleAdapter(db, { provider: "pg", schema, transaction: true }),
    emailAndPassword: {
      enabled: true,
      disableSignUp: !config.signUpOpen,
      minPasswordLength: MIN_PASSWORD,
      requireEmailVerification: true,
    },
    socialProviders: config.google ? { google: googleProvider(config.google, config) } : {},
    account: {
      // Never by itself: whoever holds an address at Google would get into an account that was made without Google.
      accountLinking: { enabled: false, disableImplicitLinking: true },
      updateAccountOnSignIn: false,
    },
    databaseHooks: {
      account: {
        create: {
          // We only need to know who it is, so nothing that opens their Google account is kept.
          before: async (account) => ({
            data: {
              ...account,
              accessToken: null,
              refreshToken: null,
              idToken: null,
              accessTokenExpiresAt: null,
              refreshTokenExpiresAt: null,
              scope: null,
            },
          }),
        },
      },
    },
    onAPIError: { errorURL: `${config.baseURL}/sign-in` },
    // So a copy of the database holds no working links.
    verification: { storeIdentifier: "hashed" },
    // A fixed 30 days. Pages can't set cookies, so extending the session there would leave the cookie behind.
    session: { expiresIn: 60 * 60 * 24 * 30, disableSessionRefresh: true },
    hooks: { before, after },
    plugins: [
      passwordLinks({
        db,
        siteURL: config.baseURL,
        signUpOpen: config.signUpOpen,
        send: config.send ?? null,
        takeAllowance: (address, kind) => takeAllowance(db, address, kind),
        later: config.later ?? ((work) => void work()),
      }),
    ],
    disabledPaths: [
      // The name people see lives in the profile, and this would only change Better Auth's copy.
      "/update-user",
      // Only the emailed link sets a password (`links.ts`). These take one at sign-up, confirm an address as soon as
      // a mail scanner opens the link, or answer sooner for an address without an account.
      "/sign-up/email",
      "/verify-email",
      "/send-verification-email",
      "/request-password-reset",
      "/reset-password",
      "/change-password",
      // Nothing here uses these. Two of them connect an account to a provider or disconnect it.
      "/link-social",
      "/unlink-account",
      "/list-accounts",
      "/account-info",
      "/get-access-token",
      "/refresh-token",
      // Errors go to our own sign-in page.
      "/error",
    ],
    rateLimit: {
      enabled: true,
      storage: "database",
      customRules: {
        "/start-sign-up": { window: 60 * 60, max: 5 },
        "/forgot-password": { window: 60 * 60, max: 5 },
        "/choose-password": { window: 60, max: 10 },
        "/sign-in/email": { window: 60, max: 10 },
        "/sign-in/social": { window: 60, max: 10 },
        // Every one of these asks Google, and may make an account.
        "/callback/*": { window: 60, max: 10 },
      },
    },
    advanced: {
      // Vercel sets this header itself and drops whatever the visitor sent, so it can't be faked there.
      ipAddress: { ipAddressHeaders: ["x-forwarded-for"] },
      // Already the default, except under a test runner, where Better Auth would quietly turn it off.
      disableOriginCheck: false,
    },
    logger: { level: "warn", log },
    telemetry: { enabled: false },
  });
}

export type Auth = ReturnType<typeof createAuth>;
