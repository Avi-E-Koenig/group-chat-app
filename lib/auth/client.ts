import { createAuthClient } from "better-auth/client";

/** Talks to /api/auth, which is where the rate limits apply. */
export const authClient = createAuthClient();
