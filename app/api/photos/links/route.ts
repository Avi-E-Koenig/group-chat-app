import { withPhotos } from "@/lib/change-photos";

const MOST = 50;

/** `{ ids, version }`, where the version is "full" or "preview". The `links` leave out every photo they can't see. */
export function POST(request: Request) {
  return withPhotos(request, ({ ids, version }) =>
    Array.isArray(ids) &&
    ids.length <= MOST &&
    ids.every((id) => typeof id === "string") &&
    (version === "full" || version === "preview")
      ? (photos) => photos.links(ids, version)
      : null,
  );
}
