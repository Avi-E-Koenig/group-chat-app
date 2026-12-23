import { beforeEach, expect, it, vi } from "vitest";
import { getSessionOf } from "@/lib/auth";
import { withUser } from "@/lib/db";
import { NotAMember } from "@/lib/db/messages";
import { deleteWaitingFiles, photosOf } from "@/lib/storage";
import { DELETE as deleteChannel, PATCH as editChannel } from "./channels/[id]/route";
import { DELETE as deleteMessage } from "./messages/[id]/route";
import { POST as confirm } from "./uploads/[id]/confirm/route";

vi.mock("server-only", () => ({}));
vi.mock("next/server", () => ({ after: (work: () => unknown) => void work() }));
vi.mock("@/lib/auth", () => ({ getSessionOf: vi.fn() }));
vi.mock("@/lib/db", () => ({ withUser: vi.fn() }));
vi.mock("@/lib/storage", () => ({ deleteWaitingFiles: vi.fn(), photosOf: vi.fn() }));
vi.mock("@/lib/realtime/server", () => ({ hint: vi.fn(), revokeWaiting: vi.fn(), announceClubs: vi.fn() }));

const context = { params: Promise.resolve({ id: "one" }) };
const request = (method: string) =>
  new Request("http://localhost/", { method, body: JSON.stringify({ name: "run", topic: "" }) });
/** What confirming an upload comes to. */
const confirming = (answer: object | null) =>
  vi.mocked(photosOf).mockReturnValue({ confirm: async () => answer } as unknown as ReturnType<typeof photosOf>);

beforeEach(() => {
  vi.resetAllMocks();
  vi.mocked(getSessionOf).mockResolvedValue({ userId: "ann" } as Awaited<ReturnType<typeof getSessionOf>>);
  vi.mocked(withUser).mockResolvedValue({ channelId: "open", id: "one", tell: [] });
});

it("deletes files after what may have queued some", async () => {
  confirming({ photo: {} });
  for (const ask of [
    () => deleteMessage(request("DELETE"), context),
    () => deleteChannel(request("DELETE"), context),
    () => confirm(request("POST"), context),
  ]) {
    vi.mocked(deleteWaitingFiles).mockClear();
    expect((await ask()).status).toBe(200);
    expect(deleteWaitingFiles).toHaveBeenCalledTimes(1);
  }
  confirming({ refusal: "not-a-photo" });
  expect((await confirm(request("POST"), context)).status).toBe(409);
  expect(deleteWaitingFiles).toHaveBeenCalledTimes(2);
});

it("does nothing for a stranger, for what isn't theirs, and after other changes", async () => {
  expect((await editChannel(request("PATCH"), context)).status).toBe(200);

  confirming(null);
  vi.mocked(withUser).mockRejectedValueOnce(new NotAMember()).mockResolvedValueOnce(null);
  expect((await deleteMessage(request("DELETE"), context)).status).toBe(404);
  expect((await deleteChannel(request("DELETE"), context)).status).toBe(404);
  expect((await confirm(request("POST"), context)).status).toBe(404);

  vi.mocked(getSessionOf).mockResolvedValue(null);
  for (const route of [deleteMessage, deleteChannel])
    expect((await route(request("DELETE"), context)).status).toBe(401);
  expect((await confirm(request("POST"), context)).status).toBe(401);
  expect(deleteWaitingFiles).not.toHaveBeenCalled();
});
