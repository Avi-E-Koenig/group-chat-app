import type { ChosenPhoto, Photo, PhotoRefusal, SentPhoto, Version } from "../domain/photo.ts";
import { NoAccess } from "./no-access.ts";

/** A photo they have chosen, made ready in the browser. */
export type NewPhoto = Omit<SentPhoto, "id"> & { key: string } & Record<Version, Blob>;

export type PhotosBackend = {
  /** Null while photos are switched off. */
  photos: {
    /** Stores both versions for a message in this channel. `onProgress` gets the bytes sent so far. */
    upload: (
      channelId: string,
      photo: NewPhoto,
      options: { signal: AbortSignal; onProgress: (bytes: number) => void },
    ) => Promise<Photo>;
    /** Links that work for about a minute. Leaves out the photos they can't see. */
    links: (ids: string[], version: Version) => Promise<{ links: { id: string; url: string }[] } | Refused>;
    download: (url: string) => Promise<Blob>;
  } | null;
};
type Refused = { refusal: PhotoRefusal };

/** The server said why it won't take or show a photo. */
export class PhotoRefused extends Error {
  readonly refusal: PhotoRefusal;
  constructor(refusal: PhotoRefusal) {
    super(refusal);
    this.refusal = refusal;
  }
}

export type PhotoView =
  | { status: "loading" | "failed" | "off" }
  | { status: "ready"; url: string }
  | { status: "refused"; refusal: PhotoRefusal };

/** For the screens. An id is the stored photo's, or the key of one that is still on its way. */
export type PhotoStore = {
  canAdd: boolean;
  getView: (id: string, version: Version) => PhotoView;
  /** Loads it, once however many ask, and says when its view changes. */
  watch: (channelId: string, id: string, version: Version, listener: () => void) => () => void;
  /** After a failure. */
  retry: (id: string, version: Version) => void;
  /** The browser couldn't show it. */
  markBroken: (id: string, version: Version) => void;
  /** In percent, while a message's photos are being uploaded. */
  getProgress: (messageKey: string) => number | null;
  watchProgress: (messageKey: string, listener: () => void) => () => void;
};

type Entry = {
  id: string;
  version: Version;
  channelId: string;
  view: PhotoView;
  bytes: number;
  failures: number;
  listeners: Set<() => void>;
  /** Being loaded, or about to be tried again. */
  isBusy: boolean;
  /** The only copy there is. */
  isUnsent: boolean;
  /** Access was lost: whatever still arrives is dropped. */
  isOver: boolean;
};
type Outgoing = {
  channelId: string;
  photos: NewPhoto[];
  /** By key, also after a failure, so that trying again doesn't upload them twice. */
  stored: Map<string, Photo>;
  sent: Map<string, number>;
  abort: AbortController;
  progress: number | null;
};

const LOADING: PhotoView = { status: "loading" };
const FAILED: PhotoView = { status: "failed" };
const OFF: PhotoView = { status: "off" };
/** As many as a browser downloads from one server. More would wait, and their links would run out meanwhile. */
const AT_ONCE = 6;
/** Photos come on screen together, so their links are asked for together. */
const GATHER_MS = 20;
/** Every attempt asks for a new link, which counts as traffic. */
const RETRY_MS = [1000, 5000];
/** After a refusal nothing is asked for. A limit may be over by then. */
const REFUSED_MS = 10 * 60_000;
/** What isn't on screen goes beyond this, the oldest first. */
const MAX_HELD = 150 * 1024 * 1024;

/** The bytes of the photos, in this tab's memory only: each is downloaded once, and gone when access to its channel is. */
export function createPhotos({ photos: backend }: PhotosBackend) {
  /** By version and id. A photo they have just sent is here under both of its ids. */
  const entries = new Map<string, Entry>();
  const waiting = new Set<Entry>();
  const outgoing = new Map<string, Outgoing>();
  const progressListeners = new Map<string, Set<() => void>>();
  let active = 0;
  let timer: ReturnType<typeof setTimeout> | undefined;
  let refused: { view: PhotoView; until: number } | null = null;

  const keyOf = (id: string, version: Version) => `${version} ${id}`;

  function show(entry: Entry, view: PhotoView) {
    if (entry.isOver) return;
    entry.isBusy = false;
    entry.view = view;
    for (const listener of entry.listeners) listener();
  }

  function add(channelId: string, id: string, version: Version): Entry {
    const entry: Entry = {
      ...{ id, version, channelId, view: LOADING, bytes: 0, failures: 0 },
      ...{ listeners: new Set(), isBusy: false, isUnsent: false, isOver: false },
    };
    entries.set(keyOf(id, version), entry);
    return entry;
  }

  function hold(entry: Entry, blob: Blob) {
    if (entry.isOver) return;
    entry.bytes = blob.size;
    show(entry, { status: "ready", url: URL.createObjectURL(blob) });
    makeRoom();
  }

  function letGo(entry: Entry) {
    waiting.delete(entry);
    if (entry.view.status === "ready") URL.revokeObjectURL(entry.view.url);
    show(entry, FAILED);
    entry.isOver = true;
    for (const [key, held] of entries) if (held === entry) entries.delete(key);
  }

  function makeRoom() {
    const held = new Set(entries.values());
    let total = [...held].reduce((sum, { bytes }) => sum + bytes, 0);
    for (const entry of held) {
      if (total <= MAX_HELD) return;
      if (entry.isUnsent || entry.listeners.size > 0 || entry.bytes === 0) continue;
      total -= entry.bytes;
      letGo(entry);
    }
  }

  function want(entry: Entry) {
    if (entry.isBusy) return;
    waiting.add(entry);
    if (entry.view !== LOADING) show(entry, LOADING);
    timer ??= setTimeout(loadNext, GATHER_MS);
  }

  function loadNext() {
    timer = undefined;
    if (refused && Date.now() < refused.until) {
      const { view } = refused;
      for (const entry of waiting) show(entry, view);
      return waiting.clear();
    }
    // One they have opened doesn't wait for the small ones.
    void load("full", Infinity);
    void load("preview", AT_ONCE - active);
  }

  async function load(version: Version, most: number) {
    // Whoever wanted it may have gone.
    for (const entry of waiting) if (entry.listeners.size === 0) waiting.delete(entry);
    const batch = [...waiting].filter((entry) => entry.version === version).slice(0, Math.min(50, Math.max(0, most)));
    if (batch.length === 0) return;
    for (const entry of batch) {
      waiting.delete(entry);
      entry.isBusy = true;
    }
    active += batch.length;
    const done = () => {
      active--;
      if (waiting.size > 0) timer ??= setTimeout(loadNext, GATHER_MS);
    };
    let urls: Map<string, string>;
    try {
      const ids = batch.map(({ id }) => id);
      const answer = await backend!.links(ids, version);
      if ("refusal" in answer) {
        const view: PhotoView = { status: "refused", refusal: answer.refusal };
        refused = { view, until: Date.now() + REFUSED_MS };
        for (const entry of batch) show(entry, view);
        return batch.forEach(done);
      }
      urls = new Map(answer.links.map(({ id, url }) => [id, url]));
    } catch (error) {
      for (const entry of batch) fail(entry, !(error instanceof NoAccess));
      return batch.forEach(done);
    }
    await Promise.all(
      batch.map(async (entry) => {
        const url = urls.get(entry.id);
        try {
          if (url === undefined) fail(entry, false);
          else hold(entry, await backend!.download(url));
        } catch {
          fail(entry, true);
        }
        done();
      }),
    );
  }

  function fail(entry: Entry, mayRetry: boolean) {
    const wait = RETRY_MS[entry.failures++];
    if (!mayRetry || wait === undefined) return show(entry, FAILED);
    setTimeout(() => {
      entry.isBusy = false;
      if (!entry.isOver) want(entry);
    }, wait);
  }

  function again(entry: Entry) {
    if (!backend || entry.view.status === "ready" || entry.view.status === "loading") return;
    entry.failures = 0;
    want(entry);
  }

  const store: PhotoStore = {
    canAdd: backend !== null,
    getView: (id, version) => entries.get(keyOf(id, version))?.view ?? (backend ? LOADING : OFF),

    watch(channelId, id, version, listener) {
      if (!backend) return () => {};
      const had = entries.get(keyOf(id, version));
      const entry = had ?? add(channelId, id, version);
      const isFirst = entry.listeners.size === 0;
      entry.listeners.add(listener);
      if (isFirst && entry.view === LOADING) want(entry);
      // They have come back to it.
      else if (isFirst) again(entry);
      return () => {
        entry.listeners.delete(listener);
        makeRoom();
      };
    },

    retry(id, version) {
      const entry = entries.get(keyOf(id, version));
      if (entry) again(entry);
    },

    markBroken(id, version) {
      const entry = entries.get(keyOf(id, version));
      if (entry?.view.status !== "ready") return;
      URL.revokeObjectURL(entry.view.url);
      entry.bytes = 0;
      show(entry, FAILED);
    },

    getProgress: (messageKey) => outgoing.get(messageKey)?.progress ?? null,
    watchProgress(messageKey, listener) {
      const listeners = progressListeners.get(messageKey) ?? new Set();
      progressListeners.set(messageKey, listeners.add(listener));
      return () => {
        listeners.delete(listener);
        if (listeners.size === 0) progressListeners.delete(messageKey);
      };
    },
  };

  function setProgress(messageKey: string, message: Outgoing, isUploading: boolean) {
    const sum = (sizes: number[]) => sizes.reduce((total, size) => total + size, 0);
    const total = sum(message.photos.map(({ full, preview }) => full.size + preview.size));
    const progress = isUploading ? Math.min(100, Math.floor((100 * sum([...message.sent.values()])) / total)) : null;
    if (progress === message.progress) return;
    message.progress = progress;
    for (const listener of progressListeners.get(messageKey) ?? []) listener();
  }

  return {
    store,

    /** What the message shows until it is sent. Its photos are here at once. */
    start(channelId: string, messageKey: string, photos: NewPhoto[]): SentPhoto[] {
      const abort = new AbortController();
      outgoing.set(messageKey, {
        ...{ channelId, photos, abort, stored: new Map(), sent: new Map(), progress: null },
      });
      return photos.map(({ key, full, preview, type, width, height, description }) => {
        for (const [version, blob] of [
          ["full", full],
          ["preview", preview],
        ] as const) {
          const entry = add(channelId, key, version);
          entry.isUnsent = true;
          hold(entry, blob);
        }
        return { id: key, type, width, height, ...(description && { description }) };
      });
    },

    /** Uploads what isn't yet, and says what to send. */
    async upload(messageKey: string): Promise<ChosenPhoto[]> {
      const message = outgoing.get(messageKey);
      if (!message || !backend) throw new NoAccess();
      const { channelId, photos, stored, sent } = message;
      setProgress(messageKey, message, true);
      // One that fails ends the others.
      const abort = new AbortController();
      const signal = AbortSignal.any([abort.signal, message.abort.signal]);
      try {
        return await Promise.all(
          photos.map(async (photo) => {
            const { key, full, preview, description } = photo;
            const report = (bytes: number) => {
              sent.set(key, bytes);
              if (!signal.aborted) setProgress(messageKey, message, true);
            };
            const done = stored.get(key) ?? (await backend.upload(channelId, photo, { signal, onProgress: report }));
            stored.set(key, done);
            report(full.size + preview.size);
            // The message comes back with this id, and nothing has to be downloaded for it.
            for (const version of ["full", "preview"] as const) {
              const entry = entries.get(keyOf(key, version));
              if (entry) entries.set(keyOf(done.id, version), entry);
            }
            return { id: done.id, ...(description && { description }) };
          }),
        );
      } catch (error) {
        abort.abort();
        for (const { key } of photos) if (!stored.has(key)) sent.delete(key);
        throw error;
      } finally {
        setProgress(messageKey, message, false);
      }
    },

    /** The server doesn't take them, perhaps because they waited for more than a day. The next attempt starts over. */
    forget(messageKey: string) {
      const message = outgoing.get(messageKey);
      message?.stored.clear();
      message?.sent.clear();
    },

    /** It was sent, or they have thrown it away. */
    end(messageKey: string) {
      for (const { key } of outgoing.get(messageKey)?.photos ?? []) {
        for (const version of ["full", "preview"] as const) {
          const entry = entries.get(keyOf(key, version));
          if (entry) entry.isUnsent = false;
        }
      }
      outgoing.delete(messageKey);
      makeRoom();
    },

    /** They are no longer in there. */
    drop(channelId: string) {
      for (const [key, message] of outgoing) {
        if (message.channelId !== channelId) continue;
        message.abort.abort();
        outgoing.delete(key);
      }
      for (const entry of new Set(entries.values())) if (entry.channelId === channelId) letGo(entry);
    },
  };
}
