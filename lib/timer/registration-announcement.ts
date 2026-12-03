import { DEFAULT_LATE_ENTRY_STAGE, lateEntryStageOptions } from "@/lib/events/late-entry";
import { calculateItp, countItpPlayers } from "@/lib/itp";
import { getLevelDuration, isTournamentUnderway } from "@/lib/timer/calculate";
import type { PublicTournamentState, TournamentExtras } from "@/lib/timer/types";

const ANNOUNCEMENT_DURATION_MS = 10_000;

function getRegistrationEnd({ blindLevels, lateEntryStage, lateEntryUntil, timerState }: PublicTournamentState) {
  if (!lateEntryStage && lateEntryUntil) return Date.parse(lateEntryUntil);
  if (timerState.status === "paused" || !timerState.levelStartedAt) return null;

  const cutoffIndex = blindLevels.findIndex((level) => !level.isBreak && level.reentryCloses);
  const closingIndex = !lateEntryStage && cutoffIndex >= 0
    ? cutoffIndex - 1
    : lateEntryStageOptions(blindLevels).findIndex(({ value }) => value === (lateEntryStage ?? DEFAULT_LATE_ENTRY_STAGE));
  if (closingIndex < 0 || timerState.currentLevelIndex > closingIndex + 1) return null;

  // A manual advance stores the first level after registration with its own start time.
  const secondsUntilClose = blindLevels.slice(timerState.currentLevelIndex, closingIndex + 1)
    .reduce((seconds, level) => seconds + getLevelDuration(level), 0);
  return Date.parse(timerState.levelStartedAt) + secondsUntilClose * 1000;
}

export function isRegistrationAnnouncementVisible(state: PublicTournamentState, now: Date) {
  if (!isTournamentUnderway(state.timerState.status)) return false;
  const endedAt = getRegistrationEnd(state);
  if (endedAt === null) return false;

  const elapsedMs = now.getTime() - endedAt;
  return elapsedMs >= 0 && elapsedMs < ANNOUNCEMENT_DURATION_MS;
}

export function getRegistrationAnnouncementPoints({ players, settings }: TournamentExtras) {
  const { fund, placePoints } = calculateItp(settings.pointsGuarantee, countItpPlayers(players));
  return {
    fund: placePoints.length > 0 ? fund : 0,
    paidPlaces: placePoints.filter((points) => points > 0).length,
  };
}
