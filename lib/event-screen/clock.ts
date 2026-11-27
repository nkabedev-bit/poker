import { getEffectiveTimerState, getLevelDuration } from "@/lib/timer/calculate";
import type { TimerLevel, TimerState, TimerStatus } from "@/lib/timer/types";

/**
 * The clock part of Saturday's one-off screens — the grand final's and the side event's.
 * Both games count their levels with the hall's own `getEffectiveTimerState`; this only
 * shapes the result the way the two designs lay it out. The club plays without antes,
 * so a level here is its two blinds and its length.
 */

export type ClockLevel = {
  bigBlind: number | null;
  durationSeconds: number;
  isBreak: boolean;
  /** The playing level's number, breaks not counted; null on a break. */
  roundNumber: number | null;
  smallBlind: number | null;
};

export type ClockView = {
  level: ClockLevel | null;
  /** How much of the current level has gone, from 0 to 1. */
  progress: number;
  remainingSeconds: number;
  /** Until the next break begins; null on a break or with no break ahead. */
  secondsToBreak: number | null;
  status: TimerStatus;
  /** Playing levels in the structure, breaks not counted. */
  totalRounds: number;
  /** The levels after the current one, breaks included, nearest first. */
  upcoming: ClockLevel[];
};

export type ClockLevelSource = TimerLevel & {
  bigBlind: number | null;
  smallBlind: number | null;
};

const UPCOMING_COUNT = 3;

function toClockLevel(levels: readonly ClockLevelSource[], index: number): ClockLevel | null {
  const level = levels[index];
  if (!level) return null;

  return {
    bigBlind: level.bigBlind,
    durationSeconds: getLevelDuration(level),
    isBreak: level.isBreak,
    roundNumber: level.isBreak
      ? null
      : levels.slice(0, index + 1).filter((candidate) => !candidate.isBreak).length,
    smallBlind: level.smallBlind,
  };
}

export function buildClockView(
  timer: TimerState,
  levels: readonly ClockLevelSource[],
  now: Date,
): ClockView {
  const { currentLevelIndex, remainingSeconds } = getEffectiveTimerState(timer, levels, now);
  const level = toClockLevel(levels, currentLevelIndex);
  const duration = level?.durationSeconds ?? 0;

  const upcoming: ClockLevel[] = [];
  for (let index = currentLevelIndex + 1; upcoming.length < UPCOMING_COUNT; index++) {
    const next = toClockLevel(levels, index);
    if (!next) break;
    upcoming.push(next);
  }

  let secondsToBreak: number | null = null;
  if (level && !level.isBreak) {
    let seconds = remainingSeconds;
    for (let index = currentLevelIndex + 1; index < levels.length; index++) {
      if (levels[index].isBreak) {
        secondsToBreak = seconds;
        break;
      }
      seconds += getLevelDuration(levels[index]);
    }
  }

  return {
    level,
    progress: duration > 0 ? Math.min(1, Math.max(0, 1 - remainingSeconds / duration)) : 0,
    remainingSeconds,
    secondsToBreak,
    status: timer.status,
    totalRounds: levels.filter((candidate) => !candidate.isBreak).length,
    upcoming,
  };
}

/** "3 000 / 6 000". The gaps never break, so a pair of blinds stays on one line. */
export function formatBlinds(level: Pick<ClockLevel, "bigBlind" | "smallBlind">) {
  return `${formatChips(level.smallBlind ?? 0)} / ${formatChips(level.bigBlind ?? 0)}`;
}

/** A plain no-break space between thousands: the boards' fonts all carry that one. */
export function formatChips(value: number) {
  return Math.round(value).toLocaleString("ru-RU").replace(/\s/g, " ");
}

export function formatMinutes(seconds: number) {
  return `${Math.round(seconds / 60)} мин`;
}

/** "09:58", or "1:02:05" past an hour. */
export function formatClock(totalSeconds: number) {
  const seconds = Math.max(0, Math.floor(totalSeconds));
  const hours = Math.floor(seconds / 3600);
  const minutes = Math.floor((seconds % 3600) / 60);
  const rest = String(seconds % 60).padStart(2, "0");

  return hours > 0
    ? `${hours}:${String(minutes).padStart(2, "0")}:${rest}`
    : `${String(minutes).padStart(2, "0")}:${rest}`;
}
