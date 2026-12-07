import {
  AlarmClock,
  Anvil,
  Armchair,
  Award,
  BookOpen,
  Briefcase,
  CalendarCheck,
  CalendarRange,
  ChartNoAxesColumnIncreasing,
  Check,
  Clock,
  Compass,
  Crown,
  Dumbbell,
  Eye,
  Fish,
  Flag,
  Flame,
  Gift,
  Hammer,
  Handshake,
  Heart,
  HeartPulse,
  Layers,
  Medal,
  Megaphone,
  MessageCircleHeart,
  PartyPopper,
  Repeat2,
  Rocket,
  Shield,
  Skull,
  Sparkles,
  Star,
  Sun,
  Sunrise,
  Swords,
  Target,
  ThumbsUp,
  Ticket,
  Trophy,
  UserPlus,
  Users,
  Wand2,
  Waves,
  Zap,
} from "lucide-react";
import type { ComponentType } from "react";
import type { AchievementIcon as AchievementIconName } from "@/lib/client/achievements";

type IconProps = { className?: string; size?: number; strokeWidth?: number };

/**
 * Пистолет для Dealer Revenge: в lucide оружия нет, поэтому свой контур — та же
 * сетка 24×24, та же толщина линии и скруглённые концы, чтобы он не выбивался из
 * ряда остальных медалей.
 */
const Pistol = ({ size = 24, ...props }: IconProps) => (
  <svg
    fill="none"
    height={size}
    stroke="currentColor"
    strokeLinecap="round"
    strokeLinejoin="round"
    viewBox="0 0 24 24"
    width={size}
    xmlns="http://www.w3.org/2000/svg"
    {...props}
  >
    <path d="M3 7h17v4h-6l-2 6H8l-1-6H3z" />
    <path d="M13 11c0 1.7-1.3 3-3 3" />
  </svg>
);

function CrownPause({ size = 24, ...props }: IconProps) {
  return (
    <svg
      fill="none"
      height={size}
      stroke="currentColor"
      strokeLinecap="round"
      strokeLinejoin="round"
      viewBox="0 0 24 24"
      width={size}
      {...props}
    >
      <path d="m3 6 4.5 3L12 3l4.5 6L21 6l-2 8H5zM10 17v4m4-4v4" />
    </svg>
  );
}

function ChipTen({ size = 24, ...props }: IconProps) {
  return (
    <svg
      fill="none"
      height={size}
      stroke="currentColor"
      strokeLinecap="round"
      strokeLinejoin="round"
      viewBox="0 0 24 24"
      width={size}
      {...props}
    >
      <circle cx="12" cy="12" r="9.5" />
      <path d="M12 2.5v3m0 13v3M2.5 12h3m13 0h3M8 10l1.5-1v6" />
      <rect x="12.5" y="9" width="3.5" height="6" rx="1.75" />
    </svg>
  );
}

const ICONS: Record<AchievementIconName, ComponentType<IconProps>> = {
  "alarm-clock": AlarmClock,
  anvil: Anvil,
  armchair: Armchair,
  award: Award,
  book: BookOpen,
  briefcase: Briefcase,
  "calendar-check": CalendarCheck,
  "calendar-range": CalendarRange,
  check: Check,
  "chip-ten": ChipTen,
  clock: Clock,
  compass: Compass,
  crown: Crown,
  "crown-pause": CrownPause,
  dumbbell: Dumbbell,
  eye: Eye,
  flag: Flag,
  flame: Flame,
  gift: Gift,
  hammer: Hammer,
  handshake: Handshake,
  heart: Heart,
  "heart-pulse": HeartPulse,
  layers: Layers,
  medal: Medal,
  megaphone: Megaphone,
  message: MessageCircleHeart,
  party: PartyPopper,
  pistol: Pistol,
  podium: ChartNoAxesColumnIncreasing,
  repeat: Repeat2,
  rocket: Rocket,
  shark: Fish,
  shield: Shield,
  skull: Skull,
  sparkles: Sparkles,
  star: Star,
  sun: Sun,
  sunrise: Sunrise,
  swords: Swords,
  target: Target,
  ticket: Ticket,
  "thumbs-up": ThumbsUp,
  trophy: Trophy,
  "user-plus": UserPlus,
  users: Users,
  wand: Wand2,
  waves: Waves,
  zap: Zap,
};

export function AchievementIcon({
  className = "",
  name,
  size = 26,
}: {
  className?: string;
  name: AchievementIconName;
  size?: number;
}) {
  const Icon = ICONS[name] ?? Trophy;
  return <Icon className={className} size={size} strokeWidth={1.7} />;
}
