import { BookOpen, Clapperboard, Footprints, Gamepad2 } from "lucide-react";

const CRESTS = { run: Footprints, game: Gamepad2, book: BookOpen, film: Clapperboard };

export function Crest({ name, size }: { name: string; size: number }) {
  const Icon = CRESTS[name as keyof typeof CRESTS] ?? Footprints;
  return <Icon aria-hidden size={size} strokeWidth={2.25} />;
}
