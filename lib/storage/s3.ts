import { AwsClient } from "aws4fetch";
import type { ImageType } from "../domain/image-type.ts";
import type { PlannedFile } from "../domain/photo.ts";
import type { StorageSettings } from "./settings.ts";

/** Enough for a phone to start sending. */
const PUT_SECONDS = 5 * 60;
/** How long someone who was just removed can still open a photo (ADR 0009). */
const GET_SECONDS = 60;
/** For one request of ours. `access.drop_copies` relies on a copy being over long before ten minutes. */
const TIMEOUT_MS = 20_000;

export type PhotoStorage = ReturnType<typeof createStorage>;

/** The private bucket. Signing happens here on the server, without a request. */
export function createStorage({ endpoint, region, bucket, accessKeyId, secretAccessKey }: StorageSettings) {
  const client = new AwsClient({ service: "s3", region, accessKeyId, secretAccessKey, retries: 1 });
  const urlOf = (key: string) => new URL(`${endpoint.replace(/\/$/, "")}/${bucket}/${key}`);
  const request = (key: string, init: { method: string; headers?: Record<string, string> }) =>
    client.fetch(urlOf(key).href, { ...init, signal: AbortSignal.timeout(TIMEOUT_MS) });

  async function sign(url: URL, method: "GET" | "PUT", seconds: number, headers: Record<string, string> = {}) {
    url.searchParams.set("X-Amz-Expires", String(seconds));
    // `allHeaders`: content-type and content-length are left out of the signature otherwise, and then nobody checks them.
    return (await client.sign(url.href, { method, headers, aws: { signQuery: true, allHeaders: true } })).url;
  }

  /** For one file of exactly this type and size. The browser has to send the type as its `content-type`. */
  const signPut = (key: string, { type, bytes }: PlannedFile): Promise<string> =>
    sign(urlOf(key), "PUT", PUT_SECONDS, { "content-type": type, "content-length": String(bytes) });

  return {
    signPut,

    /** Whatever the stored file says it is, it arrives as `type`, and no cache keeps it. */
    signGet(key: string, type: ImageType): Promise<string> {
      const url = urlOf(key);
      url.searchParams.set("response-content-type", type);
      url.searchParams.set("response-cache-control", "private, no-store");
      return sign(url, "GET", GET_SECONDS);
    },

    /** For a file that comes from our own server. By signed link, because Next.js can't send a `Request` with a body. */
    async write(key: string, bytes: Uint8Array, type: ImageType): Promise<void> {
      const response = await fetch(await signPut(key, { type, bytes: bytes.length }), {
        method: "PUT",
        headers: { "content-type": type },
        body: bytes as BodyInit,
        signal: AbortSignal.timeout(TIMEOUT_MS),
      });
      await response.body?.cancel();
      if (!response.ok) throw failed("write", response);
    },

    /** False when there is nothing at `from`. */
    async copy(from: string, to: string): Promise<boolean> {
      const response = await request(to, { method: "PUT", headers: { "x-amz-copy-source": `/${bucket}/${from}` } });
      const text = await response.text();
      if (response.status === 404) return false;
      // S3 can fail after it has answered 200, and then says so in the text.
      if (!response.ok || !text.includes("CopyObjectResult")) throw failed("copy", response);
      return true;
    },

    /** The whole file, or null when it isn't exactly this long. */
    async read(key: string, bytes: number): Promise<Uint8Array | null> {
      const response = await request(key, { method: "GET", headers: { "accept-encoding": "identity" } });
      const length = response.headers.get("content-length");
      if (!response.ok || (length !== null && Number(length) !== bytes)) {
        await response.body?.cancel();
        if (!response.ok) throw failed("read", response);
        return null;
      }
      const file = new Uint8Array(await response.arrayBuffer());
      return file.length === bytes ? file : null;
    },

    /** Also fine when it is gone already. */
    async remove(key: string): Promise<void> {
      const response = await request(key, { method: "DELETE" });
      await response.body?.cancel();
      if (!response.ok && response.status !== 404) throw failed("delete", response);
    },
  };
}

const failed = (what: string, { status }: Response) => new Error(`The storage didn't ${what} a file: ${status}`);
