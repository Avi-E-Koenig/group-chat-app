import { afterEach, beforeEach, expect, it, vi } from "vitest";
import type { WindowAt, WindowPage, WindowRow } from "../domain/window.ts";
import type { MessageHandlers, ViewMessage } from "./chat-source.ts";
import { NoAccess } from "./no-access.ts";
import type { ChannelNews } from "./thread.ts";
import { openWindow } from "./window.ts";

beforeEach(() => void vi.useFakeTimers());
afterEach(() => void vi.useRealTimers());
const flush = () => vi.advanceTimersByTimeAsync(0);

const row = (seq: number, extra: Partial<WindowRow> = {}): WindowRow => ({
  id: `m${seq}`,
  seq,
  authorId: "ben",
  body: `message ${seq}`,
  createdAt: "2027-01-10T10:00:00.000Z",
  edited: false,
  deleted: false,
  rev: 0,
  ...extra,
});
const page = (rows: WindowRow[], extra: Partial<WindowPage> = {}): WindowPage => ({
  ...{ rows, hasOlder: true, hasNewer: true, latestSeq: 100 },
  ...extra,
});

function start() {
  let tell: (news: ChannelNews) => void = () => {};
  const fetchWindow = vi.fn<(id: string, thread: string | undefined, at: WindowAt) => Promise<WindowPage>>(async () =>
    page([row(9), row(10), row(11)]),
  );
  const askAgain = vi.fn();
  const window = openWindow({ fetchWindow }, "open", undefined, "m10", {
    follow: (listen) => {
      tell = listen;
      return () => {};
    },
    toView: (row) => ({ ...row, key: row.id, state: "sent" }) as unknown as ViewMessage,
    actionsIn: () => ({}) as MessageHandlers,
    askAgain,
    meet: () => {},
  });
  const stop = window.subscribe(() => {});
  const bodies = () => window.getView().messages.map(({ body }) => body);
  return { window, askAgain, fetchWindow, stop, bodies, tell: (news: ChannelNews) => tell(news) };
}

it("tries again when the first request fails, and says so only of a refusal", async () => {
  const { window, fetchWindow } = start();
  expect(window.getView().status).toBe("loading");
  await flush();
  expect(window.getView()).toMatchObject({ status: "ready", target: "m10" });

  const offline = start();
  offline.stop();
  offline.fetchWindow.mockRejectedValueOnce(new Error("offline"));
  offline.window.subscribe(() => {});
  await flush();
  expect(offline.window.getView().status).toBe("loading");
  await vi.advanceTimersByTimeAsync(1000);
  expect(offline.window.getView().status).toBe("ready");
  expect(fetchWindow).toHaveBeenCalledOnce();
});

it("reads itself again after a change in it or after it, but not before it", async () => {
  const { fetchWindow, tell, bodies } = start();
  await flush();
  tell({ type: "changed", seq: 8 } as ChannelNews);
  await flush();
  expect(fetchWindow).toHaveBeenCalledTimes(1);
  fetchWindow.mockResolvedValueOnce(page([row(9), row(10, { body: "edited", rev: 1 }), row(11)], { hasNewer: false }));
  tell({ type: "changed", seq: 10 } as ChannelNews);
  await flush();
  expect(fetchWindow).toHaveBeenLastCalledWith("open", undefined, { after: 8, upTo: 11 });
  expect(bodies()).toEqual(["message 9", "edited", "message 11"]);
});

it("doesn't miss a change that happens while it loads", async () => {
  const { fetchWindow, tell, bodies } = start();
  tell({ type: "changed", seq: 10 } as ChannelNews);
  fetchWindow.mockResolvedValueOnce(page([row(9), row(10, { body: "edited", rev: 1 }), row(11)], { hasNewer: false }));
  await flush();
  expect(bodies()).toContain("edited");
});

it("shows nothing any more once the channel is lost, also from an answer that was on its way", async () => {
  const { window, fetchWindow, tell } = start();
  await flush();
  const slow = Promise.withResolvers<WindowPage>();
  fetchWindow.mockReturnValueOnce(slow.promise);
  window.loadOlder();
  tell({ type: "lost" } as ChannelNews);
  slow.resolve(page([row(7), row(8)]));
  await flush();
  expect(window.getView()).toMatchObject({ status: "missing", messages: [], target: null });
});

it("can load a side again that failed", async () => {
  const { window, fetchWindow, bodies } = start();
  await flush();
  fetchWindow.mockRejectedValueOnce(new Error("offline"));
  window.loadNewer();
  await flush();
  expect(window.getView().newer).toBe("failed");
  fetchWindow.mockResolvedValueOnce(page([row(12)], { hasNewer: false }));
  window.loadNewer();
  await flush();
  expect(window.getView().newer).toBe("none");
  expect(bodies().at(-1)).toBe("message 12");
});

it.each(["older", "newer", "again"] as const)("clears itself when it is refused later on: %s", async (what) => {
  const { window, fetchWindow, askAgain, tell } = start();
  await flush();
  fetchWindow.mockRejectedValueOnce(new NoAccess());
  if (what === "older") window.loadOlder();
  else if (what === "newer") window.loadNewer();
  else tell({ type: "changed", seq: 10 } as ChannelNews);
  await flush();
  expect(window.getView()).toEqual({ status: "missing", messages: [], target: null, older: "none", newer: "none" });
  expect(askAgain).toHaveBeenCalledOnce();
});

it("doesn't take a refusal for the last word when access may have come back since", async () => {
  const { window, fetchWindow, askAgain, tell } = start();
  await flush();
  const slow = Promise.withResolvers<WindowPage>();
  fetchWindow.mockReturnValueOnce(slow.promise);
  window.loadOlder();
  tell({ type: "resync" } as ChannelNews);
  slow.reject(new NoAccess());
  fetchWindow.mockResolvedValueOnce(page([row(9), row(10), row(11)], { hasNewer: false }));
  await flush();
  expect(window.getView()).toMatchObject({ status: "ready", older: "more" });
  expect(askAgain).not.toHaveBeenCalled();
});

it("asks about the channel only when more than this message was refused", async () => {
  const { window, stop, fetchWindow, askAgain } = start();
  stop();
  fetchWindow.mockRejectedValueOnce(new NoAccess());
  window.subscribe(() => {});
  await flush();
  expect(window.getView().status).toBe("missing");
  expect(askAgain).not.toHaveBeenCalled();
});
