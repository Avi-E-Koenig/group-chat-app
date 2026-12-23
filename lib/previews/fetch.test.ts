import { Resolver } from "node:dns/promises";
import { execFileSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import http from "node:http";
import https from "node:https";
import net, { type AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { brotliCompressSync, deflateRawSync, deflateSync, gzipSync } from "node:zlib";
import { afterAll, afterEach, beforeAll, beforeEach, expect, it, vi } from "vitest";
import { type Connect, connect } from "./connect.ts";
import { createFetcher, MAX_BYTES } from "./fetch.ts";

vi.mock("server-only", () => ({}));

const PUBLIC = "93.184.216.34";
const HTML = "<title>The race</title>";
const PNG = Buffer.concat([Buffer.from("89504e470d0a1a0a", "hex"), Buffer.alloc(100)]);

const imageType = (bytes: Uint8Array) => {
  const start = Buffer.from(bytes.subarray(0, 4)).toString("hex");
  return start === "89504e47" ? "image/png" : start === "47494638" ? "image/gif" : null;
};
const options = { imageType, ownHosts: ["usuals.example"] };

type Handler = (request: http.IncomingMessage, response: http.ServerResponse) => void;
let handle: Handler;
let requests: http.IncomingMessage[] = [];
let folder: string;
let ca: string;
let plain: http.Server;
let secure: https.Server;
let sockets = new Set<net.Socket>();

beforeAll(async () => {
  // Made for this run, so there is no key in the repository.
  folder = mkdtempSync(join(tmpdir(), "usuals-previews-"));
  const [key, cert] = [join(folder, "key.pem"), join(folder, "cert.pem")];
  const names = "subjectAltName=DNS:a.example,DNS:b.example";
  execFileSync(
    "openssl",
    [
      "req",
      "-x509",
      "-newkey",
      "rsa:2048",
      "-nodes",
      "-keyout",
      key,
      "-out",
      cert,
      "-days",
      "1",
      "-subj",
      "/CN=test",
    ].concat("-addext", names),
    { stdio: "ignore" },
  );
  ca = readFileSync(cert, "utf8");
  const listener: Handler = (request, response) => {
    requests.push(request);
    handle(request, response);
  };
  plain = http.createServer(listener);
  secure = https.createServer({ key: readFileSync(key), cert: ca }, listener);
  for (const server of [plain, secure]) {
    server.on("connection", (socket) => {
      sockets.add(socket);
      socket.on("error", () => {});
      socket.on("close", () => sockets.delete(socket));
    });
    await new Promise<void>((done) => server.listen(0, "127.0.0.1", done));
  }
});
afterAll(() => {
  for (const server of [plain, secure]) {
    server.closeAllConnections();
    server.close();
  }
  rmSync(folder, { recursive: true });
});
beforeEach(() => {
  requests = [];
  sockets = new Set();
  handle = (_request, response) => response.setHeader("content-type", "text/html").end(HTML);
});
afterEach(() => vi.useRealTimers());

/**
 * The real connector, sent to this machine. The address check has no way around it, so names get a public address
 * here, and only that one is turned into 127.0.0.1, after the check.
 */
const toThisMachine: Connect = (request) => {
  expect(request.addresses).toEqual([PUBLIC]);
  const server = request.url.protocol === "https:" ? secure : plain;
  return connect({ ...request, addresses: ["127.0.0.1"] }, { port: (server.address() as AddressInfo).port, ca });
};

function setUp(names: Record<string, string[]> = {}, connector: Connect = toThisMachine) {
  const opened: string[] = [];
  const lines: string[] = [];
  const resolve = vi.fn(async (host: string) => names[host] ?? [PUBLIC]);
  const fetchPreview = createFetcher({
    resolve,
    connect: (request) => {
      opened.push(request.url.href);
      return connector(request);
    },
    log: (line) => lines.push(line),
  });
  return { fetch: (url: string) => fetchPreview(url, options), opened, lines, resolve };
}

const LITERALS = [
  "http://localhost/",
  "http://127.0.0.1/",
  "http://169.254.169.254/latest/meta-data/",
  "http://10.0.0.1/",
  "http://[::1]/",
  "http://[::ffff:127.0.0.1]/",
  "http://[::127.0.0.1]/",
  "http://[64:ff9b::7f00:1]/",
  "http://[2002:7f00:1::]/",
  "http://[fd00::1]/",
  "http://2130706433/",
  "http://0x7f000001/",
  "http://0x7f.1/",
  "http://0177.0.0.1/",
  "http://127.1/",
  "http://0/",
  "http://example.com:8080/",
  "https://example.com:22/",
  "http://someone@example.com/",
  "http://example.com@127.0.0.1/",
  "https://usuals.example/api",
  "ftp://example.com/",
];

it.each(LITERALS)("refuses %s with the real network, before looking up or connecting", async (url) => {
  const { fetchPreview } = await import("./index.ts");
  const socket = vi.spyOn(net.Socket.prototype, "connect");
  const lookups = [vi.spyOn(Resolver.prototype, "resolve4"), vi.spyOn(Resolver.prototype, "resolve6")];
  const line = vi.spyOn(console, "info").mockImplementation(() => {});
  try {
    expect(await fetchPreview(url, options)).toEqual({ ok: false, reason: "refused" });
    for (const reached of [socket, ...lookups]) expect(reached).not.toHaveBeenCalled();
    expect(line).toHaveBeenCalledOnce();
  } finally {
    for (const reached of [socket, ...lookups]) reached.mockRestore();
    line.mockRestore();
  }
});

it.each(LITERALS)("refuses a redirect to %s", async (url) => {
  handle = (_request, response) => response.writeHead(302, { location: url }).end();
  const { fetch, opened, resolve } = setUp();
  expect(await fetch("http://a.example/")).toEqual({ ok: false, reason: "refused" });
  expect(opened).toEqual(["http://a.example/"]);
  expect(resolve).toHaveBeenCalledOnce();
});

it.each([
  ["a private answer", ["10.0.0.1"]],
  ["one public and one private answer", [PUBLIC, "127.0.0.1"]],
  ["a private answer after many public ones", [...Array(20).fill(PUBLIC), "::1"]],
  ["an answer that isn't an address", ["localhost"]],
])("refuses a name with %s", async (_name, answer) => {
  const { fetch, opened, lines } = setUp({ "127.0.0.1.nip.io": answer });
  expect(await fetch("https://127.0.0.1.nip.io/")).toEqual({ ok: false, reason: "refused" });
  expect(opened).toEqual([]);
  expect(lines[0]).toMatch(/^Link preview: refused, host 127\.0\.0\.1\.nip\.io, url [0-9a-f]{16}$/);
});

it("asks for a name once, and connects to the answer it checked", async () => {
  const { fetch, resolve } = setUp();
  resolve.mockResolvedValueOnce([PUBLIC]).mockResolvedValue(["127.0.0.1"]);
  // toThisMachine sees the addresses it was given. The name itself doesn't exist, so a second lookup would fail.
  expect(await fetch("http://a.example/")).toMatchObject({ ok: true });
  expect(resolve).toHaveBeenCalledOnce();
  // The port is only there because this machine's server has one.
  expect(requests[0]!.headers.host).toMatch(/^a\.example:\d+$/);
});

it("checks a name again on each redirect", async () => {
  handle = (_request, response) => response.writeHead(302, { location: "/again" }).end();
  const { fetch, opened, resolve } = setUp();
  resolve.mockResolvedValueOnce([PUBLIC]).mockResolvedValue(["127.0.0.1"]);
  expect(await fetch("http://a.example/")).toEqual({ ok: false, reason: "refused" });
  expect(opened).toHaveLength(1);
});

it("never asks the system for a name in the real connector", async () => {
  const [address, port] = ["127.0.0.1", (plain.address() as AddressInfo).port];
  const request = { url: new URL("http://localhost/"), headers: {}, signal: AbortSignal.timeout(1000) };
  // 127.0.0.2 has nobody listening there. Had the name counted, localhost would have answered.
  await expect(connect({ ...request, addresses: ["127.0.0.2"] }, { port })).rejects.toThrow();
  const { body } = await connect({ ...request, addresses: ["127.0.0.2", address] }, { port });
  body.destroy();
});

it("checks the certificate for the real host name, whatever the environment says", async () => {
  vi.stubEnv("NODE_TLS_REJECT_UNAUTHORIZED", "0");
  try {
    const { fetch } = setUp();
    expect(await fetch("https://a.example/")).toMatchObject({ ok: true });
    expect(await fetch("https://other.example/")).toEqual({ ok: false, reason: "unreachable" });
    const unknown = setUp({}, (request) =>
      connect({ ...request, addresses: ["127.0.0.1"] }, { port: (secure.address() as AddressInfo).port }),
    );
    expect(await unknown.fetch("https://a.example/")).toEqual({ ok: false, reason: "unreachable" });
  } finally {
    vi.unstubAllEnvs();
  }
});

it("ignores a proxy", async () => {
  const proxy = vi.fn();
  const trap = net.createServer((socket) => {
    proxy();
    socket.destroy();
  });
  await new Promise<void>((done) => trap.listen(0, "127.0.0.1", done));
  const url = `http://127.0.0.1:${(trap.address() as AddressInfo).port}`;
  const restore = http.setGlobalProxyFromEnv({ NODE_ENV: "test", http_proxy: url, https_proxy: url });
  try {
    const { fetch } = setUp();
    expect(await fetch("http://a.example/")).toMatchObject({ ok: true });
    expect(await fetch("https://a.example/")).toMatchObject({ ok: true });
    expect(proxy).not.toHaveBeenCalled();
  } finally {
    restore();
    trap.close();
  }
});

it("follows three redirects, from their own address, and not a fourth", async () => {
  handle = ({ url }, response) => {
    const step = Number(url!.slice(1));
    if (step > 0) response.writeHead(301, { location: `./${step - 1}` }).end();
    else response.setHeader("content-type", "text/html").end(HTML);
  };
  const { fetch, opened } = setUp();
  expect(await fetch("https://a.example/3")).toMatchObject({ ok: true });
  expect(opened).toHaveLength(4);
  expect(await fetch("https://a.example/4")).toEqual({ ok: false, reason: "too-many-redirects" });
  expect(opened).toHaveLength(8);
});

it("tells the other server nothing about the sender, and closes the connection", async () => {
  const { fetch } = setUp();
  await fetch("http://a.example/x?y#z");
  expect(requests[0]!.url).toBe("/x?y");
  expect(Object.keys(requests[0]!.headers).sort()).toEqual([
    "accept",
    "accept-encoding",
    "connection",
    "host",
    "user-agent",
  ]);
  await vi.waitFor(() => expect(sockets.size).toBe(0));
});

it("never logs the address", async () => {
  const { fetch, lines } = setUp();
  await fetch("http://a.example/reset?token=secret");
  expect(lines).toHaveLength(1);
  expect(lines[0]).toMatch(/^Link preview: ok, host a\.example, url [0-9a-f]{16}$/);
});

it.each([
  ["a missing page", 404, "text/html", "bad-status"],
  ["a redirect to nowhere", 302, "text/html", "bad-status"],
  ["a PDF", 200, "application/pdf", "wrong-type"],
  ["no type", 200, "", "wrong-type"],
  ["a type that only starts the same", 200, "text/html-ish", "wrong-type"],
])("leaves %s alone", async (_name, status, type, reason) => {
  handle = (_request, response) => response.writeHead(status, type ? { "content-type": type } : {}).end(HTML);
  expect(await setUp().fetch("http://a.example/")).toEqual({ ok: false, reason });
});

it("finds nothing in a file that only claims to be a page", async () => {
  handle = (_request, response) => response.setHeader("content-type", "text/html").end(PNG);
  expect(await setUp().fetch("http://a.example/")).toEqual({ ok: false, reason: "no-title" });
});

it.each([
  ["gzip", gzipSync],
  ["br", brotliCompressSync],
  ["deflate", deflateSync],
  ["deflate", deflateRawSync],
] as const)("unpacks %s, and stops when it grows too large", async (encoding, pack) => {
  const { fetch } = setUp();
  handle = (_request, response) =>
    response.writeHead(200, { "content-type": "text/html", "content-encoding": encoding }).end(pack(HTML));
  expect(await fetch("http://a.example/")).toMatchObject({ ok: true, preview: { title: "The race" } });

  const bomb = pack(Buffer.concat([Buffer.alloc(60 * MAX_BYTES, " "), Buffer.from(HTML)]));
  expect(bomb.length).toBeLessThan(MAX_BYTES);
  handle = (_request, response) =>
    response.writeHead(200, { "content-type": "text/html", "content-encoding": encoding }).end(bomb);
  // The title comes after the limit, so finding it would mean everything was unpacked.
  expect(await fetch("http://a.example/")).toEqual({ ok: false, reason: "no-title" });
});

it.each(["gzip, gzip", "zstd", "nonsense"])("doesn't unpack %s", async (encoding) => {
  handle = (_request, response) =>
    response.writeHead(200, { "content-type": "text/html", "content-encoding": encoding }).end(HTML);
  expect(await setUp().fetch("http://a.example/")).toEqual({ ok: false, reason: "wrong-type" });
});

it("stops at packed data that never unpacks to anything", async () => {
  const empty = gzipSync("");
  const block = Buffer.concat(Array(3000).fill(empty));
  handle = (_request, response) => {
    response.writeHead(200, { "content-type": "text/html", "content-encoding": "gzip" });
    const more = () => {
      while (!response.destroyed && response.write(block));
    };
    response.on("drain", more);
    more();
  };
  expect(await setUp().fetch("http://a.example/")).toEqual({ ok: false, reason: "too-large" });
  await vi.waitFor(() => expect(sockets.size).toBe(0));
});

it("reads the first megabyte of a page that never ends", async () => {
  let sent = 0;
  handle = (_request, response) => {
    response.setHeader("content-type", "text/html").write(HTML);
    const more = () => {
      do sent += 65_536;
      while (!response.destroyed && response.write(Buffer.alloc(65_536, " ")));
    };
    response.on("drain", more);
    more();
  };
  expect(await setUp().fetch("http://a.example/")).toMatchObject({ ok: true });
  await vi.waitFor(() => expect(sockets.size).toBe(0));
  // What the system's own buffers hold comes on top.
  expect(sent).toBeLessThan(20 * MAX_BYTES);
});

it.each<[string, Handler]>([
  ["never answers", () => {}],
  [
    "trickles",
    (_request, response) => {
      response.setHeader("content-type", "text/html");
      const timer = setInterval(() => response.write(" "), 50);
      response.on("close", () => clearInterval(timer));
    },
  ],
  [
    "trickles its headers",
    ({ socket }) => {
      socket.write("HTTP/1.1 200 OK\r\n");
      const timer = setInterval(() => socket.write("X: y\r\n"), 50);
      socket.on("close", () => clearInterval(timer));
    },
  ],
  [
    "only says it will answer",
    (_request, response) => {
      const timer = setInterval(() => response.writeProcessing(), 50);
      response.on("close", () => clearInterval(timer));
    },
  ],
])(
  "gives up after five seconds on a server that %s",
  async (_name, handler) => {
    handle = handler;
    const start = performance.now();
    expect(await setUp().fetch("http://a.example/")).toEqual({ ok: false, reason: "timeout" });
    expect(performance.now() - start).toBeGreaterThan(4900);
    expect(performance.now() - start).toBeLessThan(6000);
    await vi.waitFor(() => expect(sockets.size).toBe(0));
  },
  10_000,
);

it("counts the lookup and every redirect in those five seconds", async () => {
  vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
  const never = setUp();
  never.resolve.mockImplementation(() => new Promise(() => {}));
  const answer = never.fetch("http://a.example/");
  await vi.advanceTimersByTimeAsync(5000);
  expect(await answer).toEqual({ ok: false, reason: "timeout" });
  expect(never.opened).toEqual([]);

  const slow = setUp({}, async () => {
    await new Promise((done) => setTimeout(done, 2000));
    const { Readable } = await import("node:stream");
    return { status: 302, headers: { location: "/" }, body: Readable.from([]) };
  });
  const redirected = slow.fetch("http://a.example/");
  await vi.advanceTimersByTimeAsync(5000);
  expect(await redirected).toEqual({ ok: false, reason: "timeout" });
  expect(slow.opened).toHaveLength(3);
});

it.each<[string, Handler]>([
  ["hangs up", ({ socket }) => socket.destroy()],
  [
    "switches protocols",
    ({ socket }) => socket.end("HTTP/1.1 101 Switching\r\nConnection: Upgrade\r\nUpgrade: x\r\n\r\n"),
  ],
  ["sends endless headers", ({ socket }) => socket.end(`HTTP/1.1 200 OK\r\nX: ${"y".repeat(100_000)}\r\n\r\n`)],
  ["doesn't speak HTTP", ({ socket }) => socket.end("SSH-2.0-x\r\n")],
  [
    "breaks off",
    (_request, response) => {
      response.writeHead(200, { "content-type": "text/html", "content-length": 100 }).write("<title>");
      setTimeout(() => response.destroy(), 20);
    },
  ],
  [
    "sends broken gzip",
    (_request, response) =>
      response.writeHead(200, { "content-type": "text/html", "content-encoding": "gzip" }).end(HTML),
  ],
])("answers at once when a server %s", async (_name, handler) => {
  handle = handler;
  expect(await setUp().fetch("http://a.example/")).toEqual({ ok: false, reason: "unreachable" });
});

it("says so when a name has no address", async () => {
  expect(await setUp({ "a.example": [] }).fetch("http://a.example/")).toEqual({ ok: false, reason: "not-found" });
});

/** A page whose image is answered by `image`. */
const withImage = (image: Handler, link = "https://b.example/i.png"): Handler => {
  const head = `${HTML}<meta property="og:image" content="${link}"><meta property="og:image:width" content="600">`;
  return (request, response) =>
    request.url === "/" ? response.setHeader("content-type", "text/html").end(head) : image(request, response);
};

it("brings the image's bytes along", async () => {
  handle = withImage((_request, response) => response.end(PNG));
  const { fetch, opened } = setUp();
  const result = await fetch("http://a.example/");
  expect(result).toMatchObject({ ok: true, preview: { image: { type: "image/png", width: 600, height: null } } });
  expect(result.ok && Buffer.from(result.preview.image!.bytes).equals(PNG)).toBe(true);
  expect(opened).toEqual(["http://a.example/", "https://b.example/i.png"]);
});

it.each<[string, Handler, string]>([
  ["a GIF", (_request, response) => response.end("GIF89a"), "wrong-type"],
  ["an SVG", (_request, response) => response.setHeader("content-type", "image/png").end("<svg/>"), "wrong-type"],
  ["one over 1 MB", (_request, response) => response.end(Buffer.concat([PNG, Buffer.alloc(MAX_BYTES)])), "too-large"],
  [
    "one over 1 MB that doesn't say so",
    (_request, response) => {
      response.write(PNG);
      response.end(Buffer.alloc(MAX_BYTES));
    },
    "too-large",
  ],
  [
    "one that unpacks to over 1 MB",
    (_request, response) => response.setHeader("content-encoding", "gzip").end(gzipSync(Buffer.alloc(2 * MAX_BYTES))),
    "too-large",
  ],
  [
    "a redirect to plain http",
    (_request, response) => response.writeHead(302, { location: "http://b.example/i.png" }).end(),
    "refused",
  ],
  [
    "a redirect to a private address",
    (_request, response) => response.writeHead(302, { location: "https://169.254.169.254/" }).end(),
    "refused",
  ],
])("shows the card without %s", async (_name, image, reason) => {
  handle = withImage(image);
  const { fetch, opened, lines } = setUp();
  expect(await fetch("http://a.example/")).toMatchObject({ ok: true, preview: { title: "The race", image: null } });
  expect(opened).toHaveLength(2);
  expect(lines).toEqual([expect.stringContaining(`ok without its image (${reason}), host a.example`)]);
});

it("doesn't connect for an image at a private address", async () => {
  handle = withImage(() => {}, "https://[::ffff:10.0.0.1]/i.png");
  const { fetch, opened } = setUp();
  expect(await fetch("http://a.example/")).toMatchObject({ ok: true, preview: { image: null } });
  expect(opened).toEqual(["http://a.example/"]);
});

it("waits three seconds for an image", async () => {
  handle = withImage(() => {});
  const start = performance.now();
  const { fetch, lines } = setUp();
  expect(await fetch("http://a.example/")).toMatchObject({ ok: true, preview: { image: null } });
  expect(performance.now() - start).toBeLessThan(4000);
  expect(lines[0]).toContain("(timeout)");
}, 10_000);
