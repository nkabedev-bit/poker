import { formatEventTimeLabel } from "@/lib/events/types";
import { getLevelDuration } from "@/lib/timer/calculate";
import type { LiveBlindLevel } from "@/lib/client-tma/live-state-shared";

export const DEFAULT_LATE_ENTRY_STAGE = "break:2";
export const LATE_ENTRY_STAGE_PATTERN = /^(break|level):[1-9][0-9]{0,3}$/;

export type LateEntryWindow = { open: boolean; estimatedAt: string | null };

export function lateEntryStageLabel(stage: string) {
  const [kind, number] = stage.split(":");
  return kind === "break" ? `${number}-й перерыв` : `${number}-й уровень`;
}

export function describeLateEntry(stage: string, window: LateEntryWindow) {
  const [kind, number] = stage.split(":");
  const cutoff = `До конца ${number}-го ${kind === "break" ? "перерыва" : "уровня"}`;
  return window.estimatedAt ? `${cutoff} · около ${formatEventTimeLabel(window.estimatedAt)}` : cutoff;
}

export function isLateEntryWindowOpen(window: LateEntryWindow, now = new Date()) {
  return window.open && (!window.estimatedAt || new Date(window.estimatedAt) > now);
}

export function lateEntryStageOptions(levels: Pick<LiveBlindLevel, "smallBlind" | "bigBlind" | "durationSeconds" | "breakDurationSeconds" | "isBreak">[]) {
  let breaks = 0;
  let rounds = 0;
  let seconds = 0;
  return levels.map((level) => {
    seconds += getLevelDuration(level);
    const value = level.isBreak ? `break:${++breaks}` : `level:${++rounds}`;
    const blinds = level.isBreak ? "" : ` (${level.smallBlind}/${level.bigBlind})`;
    return { label: lateEntryStageLabel(value) + blinds, seconds, value };
  });
}

export type LateEntryStageOption = ReturnType<typeof lateEntryStageOptions>[number];
