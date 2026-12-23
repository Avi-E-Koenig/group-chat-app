import { createHash } from "node:crypto";
import { pipeline, type Readable, type Transform } from "node:stream";
import { createBrotliDecompress, createGunzip, createInflate, createInflateRaw } from "node:zlib";
import { hostOf } from "../domain/links.ts";
import { isAllowedUrl, isPublicAddress, literalAddress } from "./address.ts";
import type { Connect, Resolve, Response } from "./connect.ts";
import { readPage } from "./page.ts";

export type Reason =
  /** The address isn't one we may connect to. */
  | "refused"
  | "not-found"
  | "unreachable"
  | "timeout"
  | "too-many-redirects"
  | "bad-status"
  | "wrong-type"
  | "too-large"
  | "no-title";

type PhotoType = "image/jpeg" | "image/png" | "image/webp" | "image/gif";
export type PreviewImage = {
  bytes: Uint8Array;
  type: Exclude<PhotoType, "image/gif">;
  /** What the page says, not what the bytes hold. */
  width: number | null;
  height: number | null;
};
export type Preview = {
  title: string;
  description: string | null;
  siteName: string | null;
  image: PreviewImage | null;
};
export type PreviewResult = { ok: true; preview: Preview } | { ok: false; reason: Reason };

export type PreviewOptions = {
  /** Tells what a file is by its first bytes. */
  imageType: (bytes: Uint8Array) => PhotoType | null;
  /** Our own addresses. A redirect to one is refused too. */
  ownHosts: string[];
};

export const MAX_BYTES = 1024 * 1024;
const MAX_REDIRECTS = 3;
/** Enough to get past one that is down, however many a name has. */
const MAX_ADDRESSES = 4;
const PAGE_MS = 5000;
const IMAGE_MS = 3000;
const REDIRECTS = [301, 302, 303, 307, 308];

class Failure extends Error {
  readonly reason: Reason;
  constructor(reason: Reason) {
    super(reason);
    this.reason = reason;
  }
}

/** Gives up at the deadline even when the work itself never answers. */
function before<T>(signal: AbortSignal, work: Promise<T>): Promise<T> {
  return new Promise((done, fail) => {
    const stop = () => fail(new Failure("timeout"));
    if (signal.aborted) stop();
    signal.addEventListener("abort", stop, { once: true });
    work.then(done, fail).finally(() => signal.removeEventListener("abort", stop));
  });
}

async function within<T>(ms: number, work: (signal: AbortSignal) => Promise<T>): Promise<T> {
  const deadline = new AbortController();
  const timer = setTimeout(() => deadline.abort(), ms);
  try {
    return await before(deadline.signal, work(deadline.signal));
  } catch (error) {
    if (deadline.signal.aborted) throw new Failure("timeout");
    throw error instanceof Failure ? error : new Failure("unreachable");
  } finally {
    clearTimeout(timer);
    // Also closes whatever is still open.
    deadline.abort();
  }
}

/** Unpacked while it is read. The limit counts what comes out, and what goes in, which may unpack to nothing. */
async function* read({ headers, body }: Response, tooMuch: "stop" | "fail"): AsyncGenerator<Uint8Array> {
  let out: Readable = body;
  try {
    const encoding = headers["content-encoding"]?.trim().toLowerCase() || "identity";
    if (encoding !== "identity") {
      let packed = 0;
      const limited = async function* (source: AsyncIterable<Buffer>) {
        for await (const chunk of source) {
          packed += chunk.length;
          if (packed > MAX_BYTES) throw new Failure("too-large");
          yield chunk;
        }
      };
      out = pipeline(body, limited, await unpacker(encoding, body), () => {});
    }
    let left = MAX_BYTES;
    for await (const chunk of out as AsyncIterable<Buffer>) {
      if (chunk.length > left && tooMuch === "fail") throw new Failure("too-large");
      yield chunk.subarray(0, left);
      left -= chunk.length;
      if (left <= 0 && tooMuch === "stop") return;
    }
  } finally {
    out.destroy();
    body.destroy();
  }
}

async function unpacker(encoding: string, body: Readable): Promise<Transform> {
  if (encoding === "gzip" || encoding === "x-gzip") return createGunzip();
  if (encoding === "br") return createBrotliDecompress();
  // Two of them, or one we didn't ask for.
  if (encoding !== "deflate") throw new Failure("wrong-type");
  // Some servers leave out the header that "deflate" should have, so the first byte decides.
  if (body.readableLength === 0 && !body.readableEnded) {
    await new Promise<void>((done) => {
      body.once("readable", done);
      body.once("close", done);
    });
  }
  const first = body.read(1) as Buffer | null;
  if (first) body.unshift(first);
  return first && (first[0]! & 0x0f) !== 8 ? createInflateRaw() : createInflate();
}

/**
 * Fetches a link's title, text and image from a server nobody vouches for. The one way out for all of it is `open`.
 * Only `lib/previews/index.ts` calls this with the real network. Tests pass their own, so no setting has to exist
 * that loosens a check.
 */
export function createFetcher({
  resolve,
  connect,
  log = (line) => console.info(line),
}: {
  resolve: Resolve;
  connect: Connect;
  log?: (line: string) => void;
}) {
  async function checkedAddresses(url: URL, signal: AbortSignal): Promise<string[]> {
    const literal = literalAddress(url);
    const addresses = literal ? [literal] : await before(signal, resolve(hostOf(url), signal));
    if (addresses.length === 0) throw new Failure("not-found");
    // All of them: a name with one private answer is up to something, or belongs to someone's own network.
    if (!addresses.every(isPublicAddress)) throw new Failure("refused");
    return addresses.slice(0, MAX_ADDRESSES);
  }

  /** Every request goes through here: page, image and each redirect of both. */
  async function open(
    link: URL,
    accept: string,
    signal: AbortSignal,
    rules: { httpsOnly: boolean; ownHosts: string[] },
  ) {
    let url = link;
    for (let redirects = 0; ; redirects++) {
      if (!isAllowedUrl(url, rules)) throw new Failure("refused");
      const addresses = await checkedAddresses(url, signal);
      // Nothing about the sender: no cookies, no referrer.
      const headers = { accept, "accept-encoding": "gzip, deflate, br", "user-agent": "UsualsBot/1.0 (link previews)" };
      const response = await before(signal, connect({ url, addresses, headers, signal }));
      const { location } = response.headers;
      if (!REDIRECTS.includes(response.status) || !location) {
        if (response.status >= 200 && response.status < 300) return { url, response };
        response.body.destroy();
        throw new Failure("bad-status");
      }
      response.body.destroy();
      if (redirects === MAX_REDIRECTS) throw new Failure("too-many-redirects");
      // Node reads headers as Latin-1, but servers put UTF-8 in this one.
      const next = URL.parse(Buffer.from(location, "latin1").toString(), url);
      if (!next) throw new Failure("bad-status");
      url = next;
    }
  }

  const fetchPage = (link: URL, ownHosts: string[]) =>
    within(PAGE_MS, async (signal) => {
      const { url, response } = await open(link, "text/html", signal, { httpsOnly: false, ownHosts });
      const contentType = response.headers["content-type"] ?? "";
      if (contentType.split(";")[0]!.trim().toLowerCase() !== "text/html") throw new Failure("wrong-type");
      return readPage(read(response, "stop"), contentType, url);
    });

  const fetchImage = (link: URL, { imageType, ownHosts }: PreviewOptions) =>
    within(IMAGE_MS, async (signal) => {
      const accept = "image/webp,image/png,image/jpeg";
      const { response } = await open(link, accept, signal, { httpsOnly: true, ownHosts });
      if (Number(response.headers["content-length"]) > MAX_BYTES) throw new Failure("too-large");
      const bytes = Buffer.concat(await Array.fromAsync(read(response, "fail")));
      const type = imageType(bytes);
      if (!type || type === "image/gif") throw new Failure("wrong-type");
      return { bytes, type };
    });

  return async function fetchPreview(link: string, options: PreviewOptions): Promise<PreviewResult> {
    const url = URL.parse(link);
    const say = (outcome: string) => {
      // Never the address itself: it can hold a secret.
      const hash = createHash("sha256").update(link).digest("hex").slice(0, 16);
      log(`Link preview: ${outcome}, host ${url ? hostOf(url) : "none"}, url ${hash}`);
    };
    const failed = (error: unknown): Reason => (error instanceof Failure ? error.reason : "unreachable");

    try {
      if (!url) throw new Failure("refused");
      const { title, image: wanted, ...page } = await fetchPage(url, options.ownHosts);
      if (!title) throw new Failure("no-title");
      let image: PreviewImage | null = null;
      let outcome = "ok";
      if (wanted) {
        const { url: imageLink, ...size } = wanted;
        try {
          image = { ...(await fetchImage(imageLink, options)), ...size };
        } catch (error) {
          // The card is still worth having without it.
          outcome = `ok without its image (${failed(error)})`;
        }
      }
      say(outcome);
      return { ok: true, preview: { title, ...page, image } };
    } catch (error) {
      say(failed(error));
      return { ok: false, reason: failed(error) };
    }
  };
}
