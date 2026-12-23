import { randomBytes } from "node:crypto";
import { AwsClient } from "aws4fetch";
import { createStorage } from "./s3.ts";

/** The container of `compose.yaml`. Its key works nowhere else. */
export const TEST_STORAGE = {
  endpoint: process.env.TEST_STORAGE_ENDPOINT ?? "http://127.0.0.1:54390",
  region: "us-east-1",
  accessKeyId: "test-only",
  secretAccessKey: "test-only-secret",
};

/** An empty bucket of its own for one test file. */
export async function createTestStorage() {
  if (new URL(TEST_STORAGE.endpoint).hostname !== "127.0.0.1")
    throw new Error("Storage tests only run against a container on this machine");
  const settings = { ...TEST_STORAGE, bucket: `test-${randomBytes(6).toString("hex")}` };
  const bucket = `${settings.endpoint}/${settings.bucket}`;
  const client = new AwsClient({ ...settings, service: "s3" });
  const ask = async (path: string, init?: RequestInit) => {
    const response = await client.fetch(bucket + path, init);
    if (!response.ok) throw new Error(`${init?.method ?? "GET"} ${path}: ${response.status}`);
    return response.text();
  };
  await ask("", { method: "PUT" });

  const storage = createStorage(settings);
  const keys = async () => [...(await ask("?list-type=2")).matchAll(/<Key>([^<]+)<\/Key>/g)].map(([, key]) => key!);
  const empty = async () => {
    await Promise.all((await keys()).map(storage.remove));
  };
  return {
    ...storage,
    settings,
    /** The address of a file without a signature. */
    urlOf: (key: string) => `${bucket}/${key}`,
    keys,
    empty,
    async drop() {
      await empty();
      await ask("", { method: "DELETE" });
    },
  };
}

export type TestStorage = Awaited<ReturnType<typeof createTestStorage>>;

/** As the browser does it. Resolves to the status. */
export async function put(url: string, file: Uint8Array | string, type: string): Promise<number> {
  const response = await fetch(url, { method: "PUT", headers: { "content-type": type }, body: file as BodyInit });
  await response.body?.cancel();
  return response.status;
}
