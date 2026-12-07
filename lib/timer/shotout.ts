import { getItpParticipants } from "@/lib/itp";
import { isTournamentUnderway } from "@/lib/timer/calculate";
import type { PublicTournamentState, TournamentExtras, TournamentFormat, TournamentPlayer } from "@/lib/timer/types";

const INCLUDED_PLAYERS = 40;
const POINTS_PER_EXTRA_PLAYER = 100;
const TABLE_PLACE_WEIGHTS = [200, 150, 100, 75, 50];
const FINAL_BONUS_WEIGHTS = [400, 275, 175, 100];

export function getShotoutScoring(
  players: readonly TournamentPlayer[],
  guarantee: number,
  tablesCount: number,
) {
  const participants = getItpParticipants(players);
  const fund = guarantee + POINTS_PER_EXTRA_PLAYER * Math.max(0, participants.length - INCLUDED_PLAYERS);
  const tableSizes = new Map<number, number>();
  for (const player of participants) {
    const table = player.shotoutTable ?? player.table;
    if (table && table <= tablesCount) tableSizes.set(table, (tableSizes.get(table) ?? 0) + 1);
  }

  // Each finalist keeps the table win and adds the bonus for their final place.
  const groups = FINAL_BONUS_WEIGHTS.slice(0, tablesCount).map((bonus, index) => ({
    place: index + 1,
    size: 1,
    weight: TABLE_PLACE_WEIGHTS[0] + bonus,
  }));
  let nextPlace = tablesCount + 1;
  for (let index = 1; index < TABLE_PLACE_WEIGHTS.length; index++) {
    const size = [...tableSizes.values()].filter((count) => count > index).length;
    if (size === 0) break;
    groups.push({ place: nextPlace, size, weight: TABLE_PLACE_WEIGHTS[index] });
    nextPlace += size;
  }

  // The weights total 3250 with four full tables. Shorter fields scale the same
  // weights across the places that can be awarded.
  const totalWeight = BigInt(groups.reduce((sum, { size, weight }) => sum + size * weight, 0));
  const integerFund = BigInt(fund);
  const halfWeight = totalWeight / BigInt(2);
  const pointsByPlace = new Map<number, number>([[1, 0]]);
  let winnerPoints = fund;
  let paidPlaces = 0;
  for (const { place, size, weight } of groups.slice(1)) {
    const points = Number((integerFund * BigInt(weight) + halfWeight) / totalWeight);
    pointsByPlace.set(place, points);
    winnerPoints -= points * size;
    if (points > 0) paidPlaces += size;
  }
  // Give the champion the rounding remainder so tied table places stay equal.
  pointsByPlace.set(1, winnerPoints);
  if (winnerPoints > 0) paidPlaces++;

  return { fund, paidPlaces, pointsByPlace };
}

export function isShotoutFinalAnnouncementVisible(state: PublicTournamentState, now: Date) {
  const startedAt = state.extras.shotoutFinalStartedAt;
  if (!startedAt || !isTournamentUnderway(state.timerState.status)) return false;

  const elapsed = now.getTime() - Date.parse(startedAt);
  return elapsed >= 0 && elapsed < 15_000;
}

/** Highest table number with any player (active or eliminated) in the Shotout roster. */
export function getShotoutUsedTablesCount(players: readonly Pick<TournamentPlayer, "shotoutTable" | "table">[]) {
  let maxTable = 0;
  for (const player of players) {
    const table = Number(player.shotoutTable ?? player.table ?? 0);
    if (Number.isInteger(table) && table > maxTable) maxTable = table;
  }
  return maxTable;
}

/**
 * Validates Shotout setup changes while a tournament is underway.
 * During the qualifying stage (before the final starts), tablesCount may be
 * reduced down to the highest actually used table so an empty table does not
 * block transitioning to the final.
 */
export function validateUnderwayShotoutChange(
  next: {
    shotoutFinalStack?: number;
    shotoutFinalTemplate?: string;
    tablesCount: number;
    tournamentFormat: TournamentFormat;
  },
  extras: Pick<TournamentExtras, "players" | "settings" | "shotoutFinalStartedAt">,
): "shotout_running" | "shotout_tables_occupied" | null {
  const saved = extras.settings;
  if (next.tournamentFormat !== "shotout" && saved.tournamentFormat !== "shotout") return null;

  const coreChanged =
    next.tournamentFormat !== saved.tournamentFormat ||
    next.shotoutFinalStack !== saved.shotoutFinal?.stack ||
    next.shotoutFinalTemplate !== saved.shotoutFinal?.templateId;

  if (coreChanged) return "shotout_running";
  if (next.tablesCount === saved.tablesCount) return null;

  if (extras.shotoutFinalStartedAt || next.tablesCount > saved.tablesCount) {
    return "shotout_running";
  }

  if (next.tablesCount < getShotoutUsedTablesCount(extras.players)) {
    return "shotout_tables_occupied";
  }

  return null;
}
