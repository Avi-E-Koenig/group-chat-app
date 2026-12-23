import { lookAtQuiet } from "@/lib/domain/notify";
import type { ChatSource } from "@/lib/source/chat-source";
import { useHome } from "./use-home";
import { useNow } from "./use-now";

/** Whether the viewer's quiet hours are on. It changes by itself when they begin and end. */
export function useQuiet(source: ChatSource): boolean {
  const { quietHours } = useHome(source);
  const now = useNow((now) => (quietHours ? lookAtQuiet(quietHours, now).until : null));
  if (!quietHours) return false;
  // Until the time is known, a badge that shouldn't be there would flash.
  return now === null || lookAtQuiet(quietHours, now).isQuiet;
}
