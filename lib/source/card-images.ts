export type CardImagesBackend = {
  /** Where to load the images of these cards from, for a minute. Those they can't see are left out. */
  fetchCardImages: (ids: string[]) => Promise<{ id: string; url: string }[]>;
};
export type CardImagesStore = {
  /** An address on this page, which works until they lose the channel. Null when there is no image to show now. */
  load: (channelId: string, cardId: string) => Promise<string | null>;
};

/** Requests that come this close together go as one, as when a channel opens. */
const GATHER_MS = 20;
/** Of one request. */
const MOST = 50;
/** Kept in memory. One is at most 1 MB. */
const MAX_KEPT = 100;

type Image = { channelId: string; url: Promise<string | null> };

/** Loads the image of a card once and keeps it, because every link to one counts as traffic. */
export function createCardImages(backend: CardImagesBackend) {
  const images = new Map<string, Image>();
  const waiting: { id: string; done: (url: string | null) => void }[] = [];

  async function loadWaiting() {
    const batch = waiting.splice(0, MOST);
    const answer = backend.fetchCardImages(batch.map(({ id }) => id)).catch(() => []);
    if (waiting.length > 0) void loadWaiting();
    const links = await answer;
    const urls = new Map(links.map(({ id, url }) => [id, url]));
    for (const { id, done } of batch) void download(urls.get(id)).then(done);
  }

  function forget(id: string) {
    const image = images.get(id);
    images.delete(id);
    void image?.url.then((url) => url && URL.revokeObjectURL(url));
  }

  return {
    store: {
      load(channelId, cardId) {
        const kept = images.get(cardId);
        if (kept) return kept.url;
        const url = new Promise<string | null>((done) => {
          if (waiting.length === 0) setTimeout(() => void loadWaiting(), GATHER_MS);
          waiting.push({ id: cardId, done });
        });
        const image = { channelId, url };
        images.set(cardId, image);
        if (images.size > MAX_KEPT) forget(images.keys().next().value!);
        return url.then((loaded) => {
          // Not theirs any more.
          if (images.get(cardId) !== image) return null;
          // The next time the card shows, it is worth another try.
          if (loaded === null) images.delete(cardId);
          return loaded;
        });
      },
    } satisfies CardImagesStore,
    drop(channelId: string) {
      for (const [id, image] of [...images]) if (image.channelId === channelId) forget(id);
    },
  };
}

async function download(url: string | undefined): Promise<string | null> {
  if (url === undefined) return null;
  try {
    const response = await fetch(url);
    return response.ok ? URL.createObjectURL(await response.blob()) : null;
  } catch {
    return null;
  }
}
