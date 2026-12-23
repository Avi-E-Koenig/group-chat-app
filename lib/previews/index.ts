import "server-only";
import { connect, resolve } from "./connect.ts";
import { createFetcher } from "./fetch.ts";

export type { Preview, PreviewImage, PreviewOptions, PreviewResult, Reason } from "./fetch.ts";

/** Never throws. Takes 8 seconds at most, so it runs after the answer to whoever sent the link. */
export const fetchPreview = createFetcher({ resolve, connect: (request) => connect(request) });
