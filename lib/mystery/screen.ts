import { z } from "zod";
import type { TournamentExtras } from "@/lib/timer/types";

const prizeSchema = z.object({
  id: z.string().regex(/^[a-z0-9-]{1,64}$/),
  label: z.string().trim().min(1).max(40),
  kind: z.enum(["bigBlinds", "points", "pass", "other"]),
  amount: z.number().int().min(1).max(10000),
  weight: z.number().int().min(0).max(10000),
  limit: z.number().int().min(0).max(10000).nullable(),
});

export const mysteryScreenSchema = z.object({
  enabled: z.boolean(),
  prizes: z.array(prizeSchema).max(32),
}).refine(({ prizes }) => new Set(prizes.map(p => p.id)).size === prizes.length)
  .refine(({ enabled, prizes }) => !enabled || prizes.some(p => p.weight > 0 && p.limit !== 0));

export type ScreenDeck = z.infer<typeof mysteryScreenSchema>;
export type ScreenPrize = ScreenDeck["prizes"][number];
export type MysteryReveal = Pick<ScreenPrize, "label" | "kind" | "amount"> & {
  name: string;
  chips: number;
};

// Keep account and session identifiers in the log, never on a hall announcement.
export type ScreenAward = {
  name: string;
  bountyChips: number;
  screenCard: Pick<ScreenPrize, "id" | "label" | "kind" | "amount"> & {
    session: string;
    passAccountId: string | null;
  };
};

export function isScreenAward(value: unknown): value is ScreenAward {
  return !!value && typeof value === "object" && "screenCard" in value && !!value.screenCard;
}

export function asReveal({ name, bountyChips, screenCard }: ScreenAward): MysteryReveal {
  const { kind, label, amount } = screenCard;
  return { name, chips: bountyChips, kind, label, amount };
}

export function usesScreenDeck(settings: TournamentExtras["settings"]) {
  return settings.isBounty && settings.bountyType === "mystery" && settings.mysteryScreen?.enabled === true;
}

export const initialScreenDeck: ScreenDeck = {
  enabled: false,
  prizes: [
    { id: "bb1", label: "1 ББ", kind: "bigBlinds", amount: 1, weight: 30, limit: null },
    { id: "bb2", label: "2 ББ", kind: "bigBlinds", amount: 2, weight: 15, limit: null },
    { id: "bb3", label: "3 ББ", kind: "bigBlinds", amount: 3, weight: 5, limit: null },
    { id: "pts20", label: "20 PTS", kind: "points", amount: 20, weight: 25, limit: null },
    { id: "pts40", label: "40 PTS", kind: "points", amount: 40, weight: 15, limit: null },
    { id: "pts60", label: "60 PTS", kind: "points", amount: 60, weight: 7, limit: null },
    { id: "pass", label: "Проходка", kind: "pass", amount: 1, weight: 3, limit: 1 },
  ],
};

export function prizeChances(prizes: ScreenPrize[], counts: Record<string, number>) {
  const weights = prizes.map(p => p.limit === null || (counts[p.id] ?? 0) < p.limit ? p.weight : 0);
  const total = weights.reduce((sum, weight) => sum + weight, 0);
  return weights.map(weight => total ? 100 * weight / total : 0);
}

const plurals = new Intl.PluralRules("ru-RU");

export function awardDetails({ kind, label, amount, chips }: MysteryReveal) {
  if (kind === "other") return "Физический приз";
  if (kind === "bigBlinds") {
    const prefix = label === `${amount} ББ` ? "" : `${amount} ББ · `;
    return `${prefix}+${chips.toLocaleString("ru-RU")} в стек`;
  }
  if (kind === "points") return `+${amount} в рейтинг`;
  const form = plurals.select(amount);
  return `${amount} ${form === "one" ? "проходка" : form === "few" ? "проходки" : "проходок"} на турнир`;
}
