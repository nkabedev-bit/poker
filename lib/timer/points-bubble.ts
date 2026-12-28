import { calculateTournamentItp, getItpParticipants } from "@/lib/itp";
import { getEffectiveTimerState, isTournamentUnderway } from "@/lib/timer/calculate";
import { getRegistrationClosingIndex } from "@/lib/timer/registration-announcement";
import type { PublicTournamentState } from "@/lib/timer/types";

export function getPointsBubblePlaces({
  blindLevels, extras, finishPlace, lateEntryStage, lateEntryUntil, now, registrationStatus, timerState,
}: Pick<PublicTournamentState, "blindLevels" | "timerState"> & {
  extras: Pick<PublicTournamentState["extras"], "players" | "settings">;
  finishPlace: number | null;
  lateEntryStage?: string;
  lateEntryUntil?: string;
  now: Date;
  registrationStatus: PublicTournamentState["tournament"]["registrationStatus"];
}) {
  if (!finishPlace || !extras.settings.pointsGuarantee || !isTournamentUnderway(timerState.status)) return null;

  const closingIndex = getRegistrationClosingIndex(blindLevels, lateEntryStage);
  const { currentLevelIndex, remainingSeconds } = getEffectiveTimerState(timerState, blindLevels, now);
  const stagePassed = closingIndex !== null &&
    (currentLevelIndex > closingIndex || (currentLevelIndex === closingIndex && remainingSeconds === 0));
  const registrationClosed = lateEntryStage
    ? stagePassed
    : registrationStatus === "closed" || (lateEntryUntil ? now.getTime() >= Date.parse(lateEntryUntil) : stagePassed);
  if (!registrationClosed) return null;

  const participants = getItpParticipants(extras.players);
  const { placePoints } = calculateTournamentItp(extras.settings, participants.length);
  const paidPlaces = placePoints.length;
  if (paidPlaces === 0 || placePoints[paidPlaces - 1] <= 0 || finishPlace !== paidPlaces + 1) return null;

  return participants.filter((player) => player.status === "active").length === paidPlaces ? paidPlaces : null;
}
