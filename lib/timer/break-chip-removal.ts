import type { BlindLevel } from "@/lib/timer/types";

const CHIP_REMOVAL_NOTICES: Partial<Record<number, string>> = {
  2: "Обмен фишек номиналом 100",
  3: "Обмен фишек номиналом 500 и 1000",
};

/** How many breaks have started by this level, the current one included. */
export function getBreakNumber(levels: BlindLevel[], currentLevelIndex: number) {
  if (currentLevelIndex < 0 || !levels[currentLevelIndex]?.isBreak) return null;

  return levels.slice(0, currentLevelIndex + 1).filter((level) => level.isBreak).length;
}

/** The club exchanges specific chip denominations on the second and third breaks. */
export function getBreakChipRemovalNotice(levels: BlindLevel[], currentLevelIndex: number) {
  const breakNumber = getBreakNumber(levels, currentLevelIndex);
  return breakNumber === null ? null : CHIP_REMOVAL_NOTICES[breakNumber] ?? null;
}
