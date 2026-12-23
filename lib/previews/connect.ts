import { Resolver } from "node:dns/promises";
import http from "node:http";
import https from "node:https";
import type { TcpNetConnectOpts } from "node:net";
import type { Readable } from "node:stream";

/** All addresses of a name. It must say everything it knows: the caller refuses the name if one isn't public. */
export type Resolve = (host: string, signal: AbortSignal) => Promise<string[]>;
export type Response = { status: number; headers: http.IncomingHttpHeaders; body: Readable };
export type Request = {
  url: URL;
  /** The checked ones, and the only ones it may connect to. */
  addresses: string[];
  headers: Record<string, string>;
  signal: AbortSignal;
};
export type Connect = (request: Request) => Promise<Response>;

/**
 * Asks DNS itself, not the system: that would add this network's own names and search domains, and its slow answers
 * hold threads that the whole server shares.
 */
export const resolve: Resolve = async (host, signal) => {
  const resolver = new Resolver({ timeout: 2000, tries: 2 });
  const cancel = () => resolver.cancel();
  signal.addEventListener("abort", cancel, { once: true });
  try {
    const answers = await Promise.allSettled([resolver.resolve4(host), resolver.resolve6(host)]);
    return answers.flatMap((answer) => (answer.status === "fulfilled" ? answer.value : []));
  } finally {
    signal.removeEventListener("abort", cancel);
  }
};

/**
 * One request, to the given addresses only. It is Node's own client and not undici: `lookup` is all that's needed to
 * pin the address, it never follows a redirect, and there is no shared pool or dispatcher to configure wrongly.
 */
export function connect(
  { url, addresses, headers, signal }: Request,
  /** For tests, which reach servers on this machine. `lib/previews/index.ts` has no way to pass it. */
  local: { port?: number; ca?: string } = {},
): Promise<Response> {
  const secure = url.protocol === "https:";
  const { Agent, request } = secure ? https : http;
  const answers = addresses.map((address) => ({ address, family: address.includes(":") ? 6 : 4 }));
  return new Promise((done, fail) => {
    const options: https.RequestOptions &
      Pick<TcpNetConnectOpts, "autoSelectFamily" | "autoSelectFamilyAttemptTimeout"> = {
      ...local,
      headers,
      signal,
      // Its own agent, so no connection is reused and no proxy setting applies.
      agent: new Agent({ keepAlive: false }),
      lookup: (_host, options, answer) => {
        if (options.all) answer(null, answers);
        else answer(null, answers[0]!.address, answers[0]!.family);
      },
      autoSelectFamily: true,
      autoSelectFamilyAttemptTimeout: 1000,
      maxHeaderSize: 16 * 1024,
      insecureHTTPParser: false,
      // Said out loud, because NODE_TLS_REJECT_UNAUTHORIZED would otherwise turn it off.
      rejectUnauthorized: true,
    };
    const sent = request(url, options);
    sent.on("response", (body) => {
      // Whoever reads it hears about errors. This is for one that is thrown away.
      body.on("error", () => {});
      done({ status: body.statusCode ?? 0, headers: body.headers, body });
    });
    sent.on("error", fail);
    // An answer like "101 Switching Protocols" ends without an error.
    sent.on("close", () => fail(new Error("Closed without an answer")));
    sent.end();
  });
}
