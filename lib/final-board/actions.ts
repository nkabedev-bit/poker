import { z } from "zod";
import { getEffectiveTimerState, getLevelDuration } from "@/lib/timer/calculate";
import type { TimerState } from "@/lib/timer/types";
import {
  DEFAULT_FINAL_BOARD_TITLE,
  toTimerLevels,
  type FinalBoardLevel,
  type FinalBoardPlayer,
  type FinalBoardState,
} from "@/lib/final-board/state";
import { parseLevelsText, parsePlayersText, playerKey } from "@/lib/final-board/setup-text";

/**
 * Everything the control page can do to the board, as pure steps from one state to the
 * next. Each press is sent as one of these rather than as a whole new board, so a phone
 * and a laptop pressing at once each land on top of the other's press.
 *
 * The clock follows the desk's own (`app/api/tma/timer/[action]/route.ts`): a level
 * runs from `levelStartedAt`, a pause keeps what was left, and a resume backdates the
 * level by the part already played. One difference: changing the level while paused
 * stays paused, so nobody starts the room's clock by fixing a level on a break.
 */

const MAX_ADJUST_SECONDS = 10 * 60;
const MAX_TITLE_LENGTH = 60;
const MAX_STACK = 100_000_000;

export const finalBoardActionSchema = z.discriminatedUnion("type", [
  z.object({ type: z.literal("start") }),
  z.object({ type: z.literal("pause") }),
  z.object({ type: z.literal("next") }),
  z.object({ type: z.literal("previous") }),
  z.object({
    seconds: z.number().int().min(-MAX_ADJUST_SECONDS).max(MAX_ADJUST_SECONDS).refine((value) => value !== 0),
    type: z.literal("adjust"),
  }),
  z.object({ type: z.literal("finish") }),
  z.object({ type: z.literal("reset") }),
  z.object({
    knockedOutBy: z.string().min(1).nullable().default(null),
    playerId: z.string().min(1),
    type: z.literal("eliminate"),
  }),
  z.object({ type: z.literal("undo-elimination") }),
  z.object({ playerId: z.string().min(1), taken: z.boolean(), type: z.literal("addon") }),
  z.object({ paid: z.boolean(), playerId: z.string().min(1), type: z.literal("paid") }),
  z.object({
    addonPrice: z.number().int().min(0).max(MAX_STACK),
    addonStack: z.number().int().min(0).max(MAX_STACK),
    levelsText: z.string().max(10_000),
    playersText: z.string().max(10_000),
    startingStack: z.number().int().min(0).max(MAX_STACK),
    title: z.string().max(200),
    type: z.literal("setup"),
  }),
]);

export type FinalBoardAction = z.infer<typeof finalBoardActionSchema>;

export type FinalBoardActionResult =
  | { ok: true; state: FinalBoardState }
  | { error: string; ok: false };

function refuse(error: string): FinalBoardActionResult {
  return { error, ok: false };
}

function withTimer(state: FinalBoardState, timer: Partial<TimerState>): FinalBoardActionResult {
  return { ok: true, state: { ...state, timer: { ...state.timer, ...timer } } };
}

function durationAt(levels: readonly FinalBoardLevel[], index: number) {
  return getLevelDuration(toTimerLevels(levels)[index] ?? null);
}

function effective(state: FinalBoardState, now: Date) {
  return getEffectiveTimerState(state.timer, toTimerLevels(state.levels), now);
}

function clamp(value: number, min: number, max: number) {
  return Math.min(max, Math.max(min, value));
}

/** Starts the clock at `index` with `remaining` seconds left on it. */
function runFrom(index: number, remaining: number, duration: number, now: Date): Partial<TimerState> {
  return {
    currentLevelIndex: index,
    finishedAt: null,
    levelStartedAt: new Date(now.getTime() - (duration - remaining) * 1000).toISOString(),
    pausedRemainingSeconds: null,
    status: "running",
  };
}

function start(state: FinalBoardState, now: Date): FinalBoardActionResult {
  const { status, currentLevelIndex, pausedRemainingSeconds } = state.timer;
  if (status === "running") return { ok: true, state };
  if (state.levels.length === 0) return refuse("Сначала задайте структуру блайндов");

  const index = clamp(currentLevelIndex, 0, state.levels.length - 1);
  const duration = durationAt(state.levels, index);

  // A pause, or a finish pressed by mistake, picks up where it stopped.
  if (status === "paused" || status === "finished") {
    return withTimer(state, runFrom(index, clamp(pausedRemainingSeconds ?? duration, 0, duration), duration, now));
  }

  // The first start of the evening dates its sheets.
  const started = { ...state, startedAt: state.startedAt ?? now.toISOString() };
  return withTimer(started, runFrom(index, duration, duration, now));
}

function pause(state: FinalBoardState, now: Date): FinalBoardActionResult {
  if (state.timer.status !== "running") return { ok: true, state };

  const { currentLevelIndex, remainingSeconds } = effective(state, now);
  return withTimer(state, {
    currentLevelIndex,
    pausedRemainingSeconds: remainingSeconds,
    status: "paused",
  });
}

function moveLevel(state: FinalBoardState, step: 1 | -1, now: Date): FinalBoardActionResult {
  if (state.levels.length === 0) return refuse("Сначала задайте структуру блайндов");
  if (state.timer.status === "finished") return refuse("Турнир завершён — сначала нажмите «Старт»");

  const { currentLevelIndex } = effective(state, now);
  const index = clamp(currentLevelIndex + step, 0, state.levels.length - 1);
  const duration = durationAt(state.levels, index);

  if (state.timer.status === "running") return withTimer(state, runFrom(index, duration, duration, now));
  if (state.timer.status === "paused") {
    return withTimer(state, { currentLevelIndex: index, pausedRemainingSeconds: duration });
  }

  return withTimer(state, { currentLevelIndex: index });
}

function adjust(state: FinalBoardState, seconds: number, now: Date): FinalBoardActionResult {
  const { status } = state.timer;
  if (status !== "running" && status !== "paused") return refuse("Таймер не запущен");

  const { currentLevelIndex, remainingSeconds } = effective(state, now);
  const duration = durationAt(state.levels, currentLevelIndex);
  const remaining = clamp(remainingSeconds + seconds, 0, duration);

  if (status === "paused") return withTimer(state, { pausedRemainingSeconds: remaining });
  return withTimer(state, runFrom(currentLevelIndex, remaining, duration, now));
}

function finish(state: FinalBoardState, now: Date): FinalBoardActionResult {
  if (state.timer.status === "finished") return { ok: true, state };

  const { currentLevelIndex, remainingSeconds } = effective(state, now);
  return withTimer(state, {
    currentLevelIndex,
    finishedAt: now.toISOString(),
    pausedRemainingSeconds: remainingSeconds,
    status: "finished",
  });
}

function reset(state: FinalBoardState): FinalBoardActionResult {
  return {
    ok: true,
    state: {
      ...state,
      players: state.players.map((player) => ({
        ...player,
        addon: false,
        eliminatedAt: null,
        finishPlace: null,
        knockedOutBy: null,
        paid: false,
      })),
      startedAt: null,
      timer: {
        currentLevelIndex: 0,
        finishedAt: null,
        levelStartedAt: null,
        pausedRemainingSeconds: null,
        registrationClosesAt: null,
        status: "not_started",
      },
    },
  };
}

function eliminate(
  state: FinalBoardState,
  input: { knockedOutBy: string | null; playerId: string },
  now: Date,
): FinalBoardActionResult {
  const player = state.players.find((candidate) => candidate.id === input.playerId);
  if (!player) return refuse("Игрок не найден — обновите страницу");
  if (player.finishPlace !== null) return refuse(`${player.name} уже вылетел`);

  const stillIn = state.players.filter((candidate) => candidate.finishPlace === null).length;
  if (stillIn <= 1) return refuse(`${player.name} — последний в игре, это чемпион`);

  if (input.knockedOutBy !== null) {
    const killer = state.players.find((candidate) => candidate.id === input.knockedOutBy);
    if (!killer || killer.id === player.id) return refuse("Выбивший игрок не найден — обновите страницу");
    if (killer.finishPlace !== null) return refuse(`${killer.name} уже не в игре`);
  }

  return {
    ok: true,
    state: {
      ...state,
      players: state.players.map((candidate) =>
        candidate.id === player.id
          ? {
              ...candidate,
              eliminatedAt: now.toISOString(),
              finishPlace: stillIn,
              knockedOutBy: input.knockedOutBy,
            }
          : candidate,
      ),
    },
  };
}

function undoElimination(state: FinalBoardState): FinalBoardActionResult {
  const out = state.players.filter((player) => player.finishPlace !== null);
  if (out.length === 0) return refuse("Вылетов ещё не было");

  // The latest one out holds the best place taken so far.
  const latest = out.reduce((best, player) =>
    (player.finishPlace ?? Infinity) < (best.finishPlace ?? Infinity) ? player : best,
  );

  return {
    ok: true,
    state: {
      ...state,
      players: state.players.map((player) =>
        player.id === latest.id
          ? { ...player, eliminatedAt: null, finishPlace: null, knockedOutBy: null }
          : player,
      ),
    },
  };
}

function updatePlayer(
  state: FinalBoardState,
  playerId: string,
  change: (player: FinalBoardPlayer) => FinalBoardPlayer | string,
): FinalBoardActionResult {
  const player = state.players.find((candidate) => candidate.id === playerId);
  if (!player) return refuse("Игрок не найден — обновите страницу");

  const next = change(player);
  if (typeof next === "string") return refuse(next);

  return {
    ok: true,
    state: {
      ...state,
      players: state.players.map((candidate) => (candidate.id === playerId ? next : candidate)),
    },
  };
}

/** An addon taken back takes its payment with it: nothing is owed for it any more. */
function addon(state: FinalBoardState, playerId: string, taken: boolean): FinalBoardActionResult {
  return updatePlayer(state, playerId, (player) => ({
    ...player,
    addon: taken,
    paid: taken ? player.paid : false,
  }));
}

function paid(state: FinalBoardState, playerId: string, isPaid: boolean): FinalBoardActionResult {
  return updatePlayer(state, playerId, (player) =>
    isPaid && !player.addon
      ? `${player.name} не брал аддон — платить нечего`
      : { ...player, paid: isPaid },
  );
}

function sameRoster(players: readonly FinalBoardPlayer[], names: readonly string[]) {
  return (
    players.length === names.length &&
    players.every((player, index) => player.id === playerKey(names[index]))
  );
}

function setup(
  state: FinalBoardState,
  input: {
    addonPrice: number;
    addonStack: number;
    levelsText: string;
    playersText: string;
    startingStack: number;
    title: string;
  },
  now: Date,
): FinalBoardActionResult {
  const players = parsePlayersText(input.playersText);
  const levels = parseLevelsText(input.levelsText);
  const errors = [
    ...(players.ok ? [] : players.errors.map((error) => `Игроки — ${error}`)),
    ...(levels.ok ? [] : levels.errors.map((error) => `Блайнды — ${error}`)),
  ];
  if (!players.ok || !levels.ok) return refuse(errors.join("\n"));

  const title = input.title.trim().replace(/\s+/g, " ") || DEFAULT_FINAL_BOARD_TITLE;
  if (title.length > MAX_TITLE_LENGTH) return refuse(`Название длиннее ${MAX_TITLE_LENGTH} символов`);

  const anyoneOut = state.players.some((player) => player.finishPlace !== null);
  if (anyoneOut && !sameRoster(state.players, players.value)) {
    return refuse("Состав меняется только до первого вылета. Сначала отмените вылеты.");
  }

  const underway = state.timer.status === "running" || state.timer.status === "paused";
  if (underway && levels.value.length === 0) return refuse("Во время игры нельзя убрать все уровни");

  const previous = new Map(state.players.map((player) => [player.id, player]));
  const nextPlayers = players.value.map((name) => {
    const id = playerKey(name);
    const kept = previous.get(id);
    return {
      addon: kept?.addon ?? false,
      eliminatedAt: kept?.eliminatedAt ?? null,
      finishPlace: kept?.finishPlace ?? null,
      id,
      knockedOutBy: kept?.knockedOutBy ?? null,
      name,
      paid: kept?.paid ?? false,
    };
  });

  // The level on the clock and the time left on it carry over to the new structure, so
  // fixing a typo in a later level mid-game does not move the room's clock.
  // A finished clock reads as zero, but keeps what was left for a mistaken finish.
  const onClock = effective(state, now);
  const lastIndex = Math.max(0, levels.value.length - 1);
  const currentLevelIndex = clamp(onClock.currentLevelIndex, 0, lastIndex);
  const duration = durationAt(levels.value, currentLevelIndex);
  const left =
    state.timer.status === "finished"
      ? (state.timer.pausedRemainingSeconds ?? duration)
      : onClock.remainingSeconds;
  const remaining = clamp(left, 0, duration);

  let timer: TimerState = { ...state.timer, currentLevelIndex };
  if (state.timer.status === "running") {
    timer = { ...timer, ...runFrom(currentLevelIndex, remaining, duration, now) };
  } else if (state.timer.status === "paused" || state.timer.status === "finished") {
    timer = { ...timer, pausedRemainingSeconds: remaining };
  }

  return {
    ok: true,
    state: {
      ...state,
      addonPrice: input.addonPrice,
      addonStack: input.addonStack,
      levels: levels.value,
      players: nextPlayers,
      startingStack: input.startingStack,
      timer,
      title,
    },
  };
}

export function applyFinalBoardAction(
  state: FinalBoardState,
  action: FinalBoardAction,
  now: Date,
): FinalBoardActionResult {
  switch (action.type) {
    case "start":
      return start(state, now);
    case "pause":
      return pause(state, now);
    case "next":
      return moveLevel(state, 1, now);
    case "previous":
      return moveLevel(state, -1, now);
    case "adjust":
      return adjust(state, action.seconds, now);
    case "finish":
      return finish(state, now);
    case "reset":
      return reset(state);
    case "eliminate":
      return eliminate(state, action, now);
    case "undo-elimination":
      return undoElimination(state);
    case "addon":
      return addon(state, action.playerId, action.taken);
    case "paid":
      return paid(state, action.playerId, action.paid);
    case "setup":
      return setup(state, action, now);
  }
}
