import { hasRegistrationNumber } from "@/lib/player-registration-number";
import type { TournamentPlayer } from "@/lib/timer/types";

const GUARANTEE_FIELD_SIZE = 40;
const PLACE_WEIGHTS = [
  500, 350, 275, 225, 190, 160, 140, 125, 110, 100,
  90, 80, 70, 65, 60, 55, 50, 45, 35, 25,
];
const FIXED_PLACES = 3;

export function getItpParticipants(players: readonly TournamentPlayer[]) {
  // Walk-ins waiting for a seat have no number. A seat or finish place also
  // identifies a participant on rosters saved before numbers were assigned.
  const participants = new Map<string, TournamentPlayer>();
  for (const player of players) {
    if (hasRegistrationNumber(player) || (player.finishPlace ?? 0) > 0 || (player.table && player.seat)) {
      participants.set(player.id, player);
    }
  }
  return [...participants.values()];
}

export function countItpPlayers(players: readonly TournamentPlayer[]) {
  return getItpParticipants(players).length;
}

export function calculateTournamentItp(
  settings: { pointsGuarantee?: number; highrollerScoring?: boolean },
  playerCount: number,
) {
  return calculateItp(settings.pointsGuarantee ?? 0, playerCount, Math.floor(playerCount / 2), settings.highrollerScoring);
}

export function calculateItp(
  guarantee: number, playerCount: number, scoringPlaces = Math.floor(playerCount / 2), highrollerScoring = false,
) {
  const baseline = BigInt(GUARANTEE_FIELD_SIZE);
  const integerFund = (BigInt(guarantee) * BigInt(Math.max(GUARANTEE_FIELD_SIZE, playerCount)) +
    baseline / BigInt(2)) / baseline;
  const fund = Number(integerFund);
  if (scoringPlaces === 0) return { fund, placePoints: [] };

  // Keep the podium weights and interpolate the remaining places on the baseline
  // curve. Scaling every weight by the interpolation denominator keeps ties exact.
  const tailSteps = Math.max(1, scoringPlaces - FIXED_PLACES - 1);
  const baselineSteps = PLACE_WEIGHTS.length - FIXED_PLACES - 1;
  const weights = highrollerScoring && playerCount === 10 && scoringPlaces === 5
    ? [35, 25, 18, 13, 9]
    : Array.from({ length: scoringPlaces }, (_, index) => {
      if (index < FIXED_PLACES) return PLACE_WEIGHTS[index] * tailSteps;

      const offset = (index - FIXED_PLACES) * baselineSteps;
      const lower = FIXED_PLACES + Math.floor(offset / tailSteps);
      const remainder = offset % tailSteps;
      return PLACE_WEIGHTS[lower] * (tailSteps - remainder) +
        (PLACE_WEIGHTS[lower + 1] ?? PLACE_WEIGHTS[lower]) * remainder;
    });
  const totalWeight = BigInt(weights.reduce((sum, weight) => sum + weight, 0));
  const shares = weights.map((weight, index) => {
    const numerator = integerFund * BigInt(weight);
    return { index, points: Number(numerator / totalWeight), remainder: numerator % totalWeight };
  });
  const remaining = Number(shares.reduce((sum, share) => sum + share.remainder, BigInt(0)) / totalWeight);
  const placePoints = shares.map((share) => share.points);
  shares.sort((a, b) => a.remainder === b.remainder ? a.index - b.index : a.remainder > b.remainder ? -1 : 1);
  for (const { index } of shares.slice(0, remaining)) placePoints[index]++;

  return { fund, placePoints };
}
