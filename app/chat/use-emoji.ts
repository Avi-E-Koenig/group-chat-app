import { useEffect, useState } from "react";
import { QUICK_REACTIONS } from "@/lib/domain/reactions";

type EmojiList = typeof import("@/lib/domain/emoji");

let list: EmojiList | null = null;
let loading: Promise<EmojiList> | null = null;

function load(): Promise<EmojiList> {
  loading ??= import("@/lib/domain/emoji").then(
    (module) => (list = module),
    (error: unknown) => {
      // The next one who needs it tries again.
      loading = null;
      throw error;
    },
  );
  return loading;
}

/** All the emoji, once `wanted`. They ship with the app but not with the page, because they are large. */
export function useEmoji(wanted: boolean): { list: EmojiList | null; failed: boolean } {
  const [state, setState] = useState({ list, failed: false });
  const has = state.list !== null;
  useEffect(() => {
    if (!wanted || has) return;
    let gone = false;
    load().then(
      (loaded) => !gone && setState({ list: loaded, failed: false }),
      () => !gone && setState({ list: null, failed: true }),
    );
    return () => {
      gone = true;
    };
  }, [wanted, has]);
  return state;
}

const quickNames = new Map(QUICK_REACTIONS.map(({ emoji, name }) => [emoji, name]));
export const isQuick = (emoji: string) => quickNames.has(emoji);

/** What a screen reader says. Until the list is there, the character has to do. */
export const nameOfEmoji = (emoji: string, from: EmojiList | null): string =>
  quickNames.get(emoji) ?? from?.emojiName(emoji) ?? emoji;
