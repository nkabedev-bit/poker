import { z } from "zod";
import { buildNicknameKey } from "@/lib/players/nickname-key";
import { REGISTRATION_NUMBERS_PER_EVENING } from "@/lib/player-registration-number";
import type { TournamentExtras } from "@/lib/timer/types";

export function splitNicknames(value: string) {
  return value.split(/[,;\n]/).map(name => name.trim()).filter(Boolean);
}

export function uniqueNicknames(names: string[]) {
  const keys = new Set<string>();
  return names.filter((name) => {
    const key = buildNicknameKey(name);
    if (keys.has(key)) return false;
    keys.add(key);
    return true;
  });
}

export const bountySpecialSchema = z.object({
  nicknames: z.array(z.string().trim().min(1).max(80).refine(name => !!buildNicknameKey(name)))
    .min(1).transform(uniqueNicknames).pipe(z.array(z.string()).max(REGISTRATION_NUMBERS_PER_EVENING)),
  points: z.number().positive().max(Number.MAX_SAFE_INTEGER / 100).multipleOf(0.01),
});

export type BountySpecial = z.infer<typeof bountySpecialSchema>;

// Ordinary games keep only a count, special games keep the actual prices.
// Changing the accounting method after a payout would reprice earlier knockouts.
export function hasBountyAwards(players: TournamentExtras["players"]) {
  return players.some(player => player.bountyCount > 0 || (player.mysteryBountyPoints ?? 0) > 0);
}

export function getBountySpecial(settings: Pick<TournamentExtras["settings"], "isBounty" | "bountyType" | "bountySpecial">) {
  return settings.isBounty && settings.bountyType === "standard" ? settings.bountySpecial ?? null : null;
}

export function specialBountyPoints(special: BountySpecial | null | undefined, name: string) {
  if (!special) return null;
  const key = buildNicknameKey(name);
  return key && special.nicknames.some(nick => buildNicknameKey(nick) === key) ? special.points : null;
}

export function activeBountyBadge(special: BountySpecial | null | undefined, player: { name: string; status: string }) {
  const points = player.status === "active" ? specialBountyPoints(special, player.name) : null;
  return points === null ? {} : { specialBountyPoints: points };
}
