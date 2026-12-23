import { createContext, type RefObject, use, useCallback, useEffect, useState, useSyncExternalStore } from "react";
import type { Version } from "@/lib/domain/photo";
import type { PhotoStore, PhotoView } from "@/lib/source/photos";

type Place = {
  photos: PhotoStore;
  channelId: string;
  /** Where a photo without a description was posted. Left out in a direct message. */
  name?: string;
};

/** The conversation whose photos are shown below. */
export const PhotoPlace = createContext<Place | null>(null);
export const usePhotoPlace = () => use(PhotoPlace)!;

/** How these photos are, loading them once `isWanted`. */
export function usePhotoViews(ids: readonly string[], version: Version, isWanted: boolean): PhotoView[] {
  const { photos, channelId } = usePhotoPlace();
  const joined = ids.join();
  const subscribe = useCallback(
    (listener: () => void) => {
      const stops = isWanted ? joined.split(",").map((id) => photos.watch(channelId, id, version, listener)) : [];
      return () => stops.forEach((stop) => stop());
    },
    [photos, channelId, joined, version, isWanted],
  );
  const read = () => ids.map((id) => photos.getView(id, version));
  // Compared by what it says, because the list is a new one each time.
  const getSnapshot = () => JSON.stringify(read());
  useSyncExternalStore(subscribe, getSnapshot, getSnapshot);
  return read();
}

/** What a photo adds below it when it fails must not move it out of reach again, so it leaves later than it comes. */
const [COMES, LEAVES] = ["800px 0px", "1600px 0px"];

/** Whether the element is close to the visible part of its list. */
export function useNear(element: RefObject<HTMLElement | null>): boolean {
  const [isNear, setIsNear] = useState(false);
  useEffect(() => {
    if (!element.current) return;
    const root = element.current.closest("[data-scroller]");
    const observer = new IntersectionObserver((entries) => setIsNear(entries.at(-1)!.isIntersecting), {
      root,
      rootMargin: isNear ? LEAVES : COMES,
    });
    observer.observe(element.current);
    return () => observer.disconnect();
  }, [element, isNear]);
  return isNear;
}

export function useUploadProgress(messageKey: string): number | null {
  const { photos } = usePhotoPlace();
  const subscribe = useCallback(
    (listener: () => void) => photos.watchProgress(messageKey, listener),
    [photos, messageKey],
  );
  const get = () => photos.getProgress(messageKey);
  return useSyncExternalStore(subscribe, get, get);
}
