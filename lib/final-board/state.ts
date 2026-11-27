import { z } from "zod";
import type { TimerLevel, TimerState } from "@/lib/timer/types";

/**
 * The grand final's board: a one-off game that runs beside the evening's main tournament
 * and shares nothing with it — not the tournament row, not the desk, not the screen.
 *
 * The whole board is one JSON document in `final_board.state`: small enough to read and
 * write whole on every press, and the timer inside it is the same `TimerState` the main
 * clock keeps, so `lib/timer/calculate.ts` counts it down the same way.
 */

export const FINAL_BOARD_ID = "grand-final";

export const DEFAULT_FINAL_BOARD_TITLE = "Финал сезона";

/** The token the board answers to without a database, for a local run of the app. */
export const DEMO_FINAL_BOARD_TOKEN = "demo-final";

const levelSchema = z
  .object({
    ante: z.number().int().min(0).default(0),
    bigBlind: z.number().int().positive().nullable(),
    durationSeconds: z.number().int().positive(),
    isBreak: z.boolean(),
    smallBlind: z.number().int().positive().nullable(),
  })
  .refine((level) => level.isBreak || (level.smallBlind !== null && level.bigBlind !== null), {
    message: "У игрового уровня должны быть блайнды",
  });

const playerSchema = z.object({
  /** Took the one addon the final allows; the entry itself is free. */
  addon: z.boolean().default(false),
  /** When they went out: the screen plays the announcement of a fresh one. */
  eliminatedAt: z.string().nullable().default(null),
  /** Null while the player is still in; the first one out takes the last place. */
  finishPlace: z.number().int().min(2).nullable().default(null),
  id: z.string().min(1),
  /** The player who knocked them out, by id; null when nobody was named. */
  knockedOutBy: z.string().nullable().default(null),
  name: z.string().min(1),
  /** Paid for the addon at the desk. Only an addon costs anything in the final. */
  paid: z.boolean().default(false),
});

const timerSchema = z.object({
  currentLevelIndex: z.number().int().min(0).default(0),
  finishedAt: z.string().nullable().default(null),
  levelStartedAt: z.string().nullable().default(null),
  pausedRemainingSeconds: z.number().int().min(0).nullable().default(null),
  registrationClosesAt: z.null().default(null),
  status: z.enum(["not_started", "running", "paused", "break", "finished"]).default("not_started"),
});

const stateSchema = z.object({
  /** What one addon costs, ₽, for the evening's finance tab. */
  addonPrice: z.number().int().min(0).default(0),
  /** Chips one addon adds; with the starting stack it gives the chips in play. */
  addonStack: z.number().int().min(0).default(0),
  levels: z.array(levelSchema).default([]),
  players: z.array(playerSchema).default([]),
  /** When the clock first started: it dates the evening's sheets, midnight or not. */
  startedAt: z.string().nullable().default(null),
  timer: timerSchema.default({
    currentLevelIndex: 0,
    finishedAt: null,
    levelStartedAt: null,
    pausedRemainingSeconds: null,
    registrationClosesAt: null,
    status: "not_started",
  }),
  /** Zero until set: the screen then shows no chips in play and no average stack. */
  startingStack: z.number().int().min(0).default(0),
  title: z.string().min(1).default(DEFAULT_FINAL_BOARD_TITLE),
});

export type FinalBoardLevel = z.infer<typeof levelSchema>;
export type FinalBoardPlayer = z.infer<typeof playerSchema>;
export type FinalBoardState = Omit<z.infer<typeof stateSchema>, "timer"> & { timer: TimerState };

/**
 * The board as stored. A fresh row holds `{}` and reads as an empty board; anything
 * else that does not fit is a bug in what wrote it, and the error says where.
 */
export function parseFinalBoardState(raw: unknown): FinalBoardState {
  const parsed = stateSchema.safeParse(raw ?? {});
  if (!parsed.success) {
    throw new Error(`Табло финала повреждено: ${z.prettifyError(parsed.error)}`);
  }

  return parsed.data;
}

export function emptyFinalBoardState(): FinalBoardState {
  return parseFinalBoardState({});
}

/** The shape `lib/timer/calculate.ts` counts down; a break here has no separate length. */
export function toTimerLevels(levels: readonly FinalBoardLevel[]): TimerLevel[] {
  return levels.map((level) => ({
    breakDurationSeconds: null,
    durationSeconds: level.durationSeconds,
    isBreak: level.isBreak,
  }));
}
