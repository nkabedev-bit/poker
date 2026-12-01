import type { BlindLevel } from "@/lib/timer/types";

const CHIP_REMOVAL_BREAKS = 3;

/** How many breaks have started by this level, the current one included. */
export function getBreakNumber(levels: BlindLevel[], currentLevelIndex: number) {
  if (currentLevelIndex < 0 || !levels[currentLevelIndex]?.isBreak) return null;

  return levels.slice(0, currentLevelIndex + 1).filter((level) => level.isBreak).length;
}

/** The club exchanges chips on the first three breaks. */
export function getBreakChipRemovalNotice(levels: BlindLevel[], currentLevelIndex: number) {
  const breakNumber = getBreakNumber(levels, currentLevelIndex);
  return breakNumber !== null && breakNumber <= CHIP_REMOVAL_BREAKS ? "Обмен фишек" : null;
}
