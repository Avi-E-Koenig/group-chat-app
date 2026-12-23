import { afterEach, beforeEach, expect, it, vi } from "vitest";
import type { NewPhoto } from "../photos.ts";
import { createMemberBackend } from "./backend.ts";

const put = vi.hoisted(() => vi.fn(async () => {}));
vi.mock("./put-file.ts", () => ({ putFile: put }));
beforeEach(() => void vi.useFakeTimers());
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
  put.mockClear();
});

const file = new Blob(["x"], { type: "image/jpeg" });
const photo: NewPhoto = { key: "a", type: "image/jpeg", width: 3, height: 2, full: file, preview: file };
const stored = { id: "upload-1", type: "image/jpeg", width: 3, height: 2 };

/** `confirm` answers for the server, or throws as a lost connection does. */
function setUp(confirm: () => Response) {
  const calls: string[] = [];
  let uploads = 0;
  vi.stubGlobal("fetch", async (path: string) => {
    calls.push(path);
    if (path.endsWith("/confirm")) return confirm();
    return Response.json({ uploadId: `upload-${++uploads}`, full: "to-full", preview: "to-preview" });
  });
  const { photos } = createMemberBackend({ viewerId: "ann", onSignedOut() {}, photosOn: true });
  /** The photo's id, or the error. */
  async function upload() {
    const { signal } = new AbortController();
    const done = photos!.upload("open", photo, { signal, onProgress() {} }).then(
      ({ id }) => id,
      (error: Error) => error,
    );
    await vi.advanceTimersByTimeAsync(20_000);
    return done;
  }
  return { upload, calls };
}

it("asks about the same upload again when the answers got lost", async () => {
  let isOffline = true;
  const { upload, calls } = setUp(() => {
    if (isOffline) throw new TypeError("Failed to fetch");
    return Response.json({ photo: stored });
  });
  expect(await upload()).toBeInstanceOf(TypeError);
  isOffline = false;
  expect(await upload()).toBe("upload-1");
  expect(new Set(calls)).toEqual(new Set(["/api/channels/open/photos", "/api/uploads/upload-1/confirm"]));
  expect(put).toHaveBeenCalledTimes(2);
  // Confirmed. When the message then comes too late for it, it takes another upload.
  await upload();
  expect(calls.at(-1)).toBe("/api/uploads/upload-2/confirm");
});

it("uploads again when the earlier upload is of no use any more", async () => {
  const answers = [
    () => Response.json({ refusal: "not-uploaded" }, { status: 409 }),
    ...Array.from({ length: 4 }, () => () => new Response(null, { status: 503 })),
    () => new Response(null, { status: 404 }),
    () => Response.json({ photo: stored }),
  ];
  const { upload, calls } = setUp(() => answers.shift()!());
  expect(await upload()).toMatchObject({ refusal: "not-uploaded" });
  expect(await upload()).toBeInstanceOf(Error);
  expect(await upload()).toBe("upload-1");
  const confirmed = calls.filter((path) => path.endsWith("/confirm")).map((path) => path.split("/")[3]);
  expect(confirmed).toEqual(["upload-1", ...Array(5).fill("upload-2"), "upload-3"]);
});
