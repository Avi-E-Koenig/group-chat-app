import { drizzleAdapter } from "@better-auth/drizzle-adapter";
import { betterAuth } from "better-auth";
import { APIError, createAuthMiddleware } from "better-auth/api";
import type { Database } from "../db/client.ts";
import { takeAllowance } from "./allowance.ts";
import { passwordLinks } from "./links.ts";
import { MIN_PASSWORD } from "./rules.ts";
import * as schema from "./schema.ts";
import type { Send } from "./sender.ts";

const before = createAuthMiddleware(async (ctx) => {
  if (ctx.path === "/sign-out") {
    // Better Auth catches a failed delete and still answers "signed out", which leaves the session usable by anyone
    // who has the cookie. Deleting it here first turns that into an error the person sees.
    const token = await ctx.getSignedCookie(ctx.context.authCookies.sessionToken.name, ctx.context.secret);
    if (token) await ctx.context.internalAdapter.deleteSession(token);
  }
});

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
    ],
    rateLimit: {
      enabled: true,
      storage: "database",
      customRules: {
        "/start-sign-up": { window: 60 * 60, max: 5 },
        "/forgot-password": { window: 60 * 60, max: 5 },
        "/choose-password": { window: 60, max: 10 },
        "/sign-in/email": { window: 60, max: 10 },
      },
    },
    advanced: {
      // Vercel sets this header itself and drops whatever the visitor sent, so it can't be faked there.
      ipAddress: { ipAddressHeaders: ["x-forwarded-for"] },
      // Already the default, except under a test runner, where Better Auth would quietly turn it off.
      disableOriginCheck: false,
    },
    telemetry: { enabled: false },
  });
}

export type Auth = ReturnType<typeof createAuth>;
