import { parseFavoriteHand, type HandCard } from "@/lib/players/favorite-hand";
import { toTimerLevels, type FinalBoardState } from "@/lib/final-board/state";
import { playerKey } from "@/lib/final-board/setup-text";
import { buildClockView, type ClockView } from "@/lib/event-screen/clock";

/**
 * What the grand final's screen draws: the clock in the middle, the ten finalists down
 * both sides in their seat order, and the announcement of whoever just went out.
 */

/** What the club knows of a finalist beyond the board: read apart, every few minutes. */
export type FinalistFace = {
  avatarUrl: string | null;
  /** Their favourite hand as the mini-app stores it, "AsKs". */
  hand: string | null;
  seasonPlace: number | null;
  seasonPoints: number | null;
};

/** Faces by `playerKey` of the finalist's name. */
export type FinalistFaces = Record<string, FinalistFace>;

export type FinalSeat = {
  avatarUrl: string | null;
  hand: readonly [HandCard, HandCard] | null;
  id: string;
  isOut: boolean;
  name: string;
  /** The finishing place once known: the champion's 1 included. */
  place: number | null;
  seasonPlace: number | null;
  seasonPoints: number | null;
  /** 1-based, the order the players were entered in. */
  seat: number;
};

export type FinalElimination = {
  id: string;
  knockedOutBy: FinalSeat | null;
  player: FinalSeat;
  recordedAt: string;
};

export type FinalScreenView = {
  averageStack: number | null;
  champion: FinalSeat | null;
  /** Every chip on the table: the starting stacks and the addons taken. */
  chipsInPlay: number | null;
  clock: ClockView;
  eliminations: FinalElimination[];
  playersLeft: number;
  playersTotal: number;
  seats: FinalSeat[];
  title: string;
};

const NO_FACE: FinalistFace = { avatarUrl: null, hand: null, seasonPlace: null, seasonPoints: null };

export function buildFinalScreenView(
  state: FinalBoardState,
  faces: FinalistFaces,
  now: Date,
): FinalScreenView {
  const timerLevels = toTimerLevels(state.levels);
  const clock = buildClockView(
    state.timer,
    state.levels.map((level, index) => ({ ...level, ...timerLevels[index] })),
    now,
  );

  const stillIn = state.players.filter((player) => player.finishPlace === null);
  const championId = stillIn.length === 1 && state.players.length > 1 ? stillIn[0].id : null;

  const seats: FinalSeat[] = state.players.map((player, index) => {
    const face = faces[playerKey(player.name)] ?? NO_FACE;
    return {
      avatarUrl: face.avatarUrl,
      hand: parseFavoriteHand(face.hand),
      id: player.id,
      isOut: player.finishPlace !== null,
      name: player.name,
      place: player.id === championId ? 1 : player.finishPlace,
      seasonPlace: face.seasonPlace,
      seasonPoints: face.seasonPoints,
      seat: index + 1,
    };
  });
  const seatById = new Map(seats.map((seat) => [seat.id, seat]));

  const eliminations = state.players
    .filter((player) => player.finishPlace !== null && player.eliminatedAt !== null)
    .map((player) => ({
      id: `${player.id}:${player.eliminatedAt}`,
      knockedOutBy: player.knockedOutBy ? (seatById.get(player.knockedOutBy) ?? null) : null,
      player: seatById.get(player.id)!,
      recordedAt: player.eliminatedAt!,
    }))
    .sort((a, b) => a.recordedAt.localeCompare(b.recordedAt));

  const chipsInPlay =
    state.startingStack > 0
      ? state.startingStack * state.players.length + state.addonStack * state.addons
      : null;

  return {
    averageStack: chipsInPlay !== null && stillIn.length > 0 ? chipsInPlay / stillIn.length : null,
    champion: championId ? (seatById.get(championId) ?? null) : null,
    chipsInPlay,
    clock,
    eliminations,
    playersLeft: stillIn.length,
    playersTotal: state.players.length,
    seats,
    title: state.title,
  };
}
