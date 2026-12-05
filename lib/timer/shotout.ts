import { calculateItp, getItpParticipants } from "@/lib/itp";
import { isTournamentUnderway } from "@/lib/timer/calculate";
import type { PublicTournamentState, TournamentPlayer } from "@/lib/timer/types";

export function getShotoutScoring(
  players: readonly TournamentPlayer[],
  guarantee: number,
  tablesCount: number,
) {
  const participants = getItpParticipants(players);
  const tableSizes = new Map<number, number>();
  for (const player of participants) {
    const table = player.shotoutTable ?? player.table;
    if (table && table <= tablesCount) tableSizes.set(table, (tableSizes.get(table) ?? 0) + 1);
  }

  const groupSizes = Array.from({ length: 4 }, (_, index) =>
    [...tableSizes.values()].filter((count) => count >= index + 2).length,
  );
  const paidPlaces = tablesCount + groupSizes.reduce((sum, size) => sum + size, 0);
  const { fund, placePoints } = calculateItp(guarantee, participants.length, paidPlaces);
  const pointsByPlace = new Map(placePoints.slice(0, tablesCount).map((points, index) => [index + 1, points]));

  let start = tablesCount;
  for (const size of groupSizes) {
    if (size === 0) break;
    const total = placePoints.slice(start, start + size).reduce((sum, points) => sum + points, 0);
    pointsByPlace.set(start + 1, Number((total / size).toFixed(2)));
    start += size;
  }

  return { fund, paidPlaces: guarantee > 0 ? paidPlaces : 0, pointsByPlace };
}

export function isShotoutFinalAnnouncementVisible(state: PublicTournamentState, now: Date) {
  const startedAt = state.extras.shotoutFinalStartedAt;
  if (!startedAt || !isTournamentUnderway(state.timerState.status)) return false;

  const elapsed = now.getTime() - Date.parse(startedAt);
  return elapsed >= 0 && elapsed < 15_000;
}
