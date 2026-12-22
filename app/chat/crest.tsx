import {
  Bike,
  BookOpen,
  Camera,
  Clapperboard,
  Dices,
  Footprints,
  Gamepad2,
  type LucideIcon,
  Mountain,
  Music,
  Palette,
  Sprout,
  Utensils,
} from "lucide-react";
import type { CrestName } from "@/lib/domain/club";

const ICONS: Record<CrestName, LucideIcon> = {
  run: Footprints,
  game: Gamepad2,
  book: BookOpen,
  film: Clapperboard,
  bike: Bike,
  climb: Mountain,
  music: Music,
  photo: Camera,
  food: Utensils,
  garden: Sprout,
  dice: Dices,
  art: Palette,
};

export function Crest({ name, size }: { name: string; size: number }) {
  const Icon = ICONS[name as CrestName] ?? Footprints;
  return <Icon aria-hidden size={size} strokeWidth={2.25} />;
}
