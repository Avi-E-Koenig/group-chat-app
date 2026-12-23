import type { BrowserContext } from "@playwright/test";

/** Keeps every page of this context away from Ably, for tests that aren't about live events. The rest works. */
export const stayOffline = (context: BrowserContext) =>
  context.route("**/api/ably/token", (route) => route.fulfill({ status: 503 }));
