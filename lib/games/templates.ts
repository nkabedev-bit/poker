import type { TournamentEvent } from "@/lib/events/types";
import { makeEventTemplate } from "@/lib/events/templates";
import type { PublicTournamentState } from "@/lib/timer/types";

// Capture values, never roster, session, channel credentials, catalogue or timer.
export function gameSnapshot(state: PublicTournamentState, poster?: TournamentEvent | null) {
  const { extras, tournament, blindLevels } = state;
  const { settings, pts, prizes } = extras;
  const { sheetsSessionStartedAt, statsCountedAt, ...rules } = settings;
  void sheetsSessionStartedAt;
  void statsCountedAt;
  if (!blindLevels.length || blindLevels[0].isBreak) throw Error("Проверьте первый уровень");
  return structuredClone({
    version: 1 as const,
    title: tournament.name,
    logo: tournament.logoUrl,
    stack: tournament.startingStack,
    minutes: tournament.registrationMinutes,
    settings: rules,
    prizes,
    points: {
      enabled: pts.enabled, placePoints: pts.placePoints, bountyPoints: pts.bountyPoints,
      firstPlace: pts.firstPlace, secondPlace: pts.secondPlace, thirdPlace: pts.thirdPlace,
    },
    levels: blindLevels.map((l, i) => ({
      level_order: i + 1, small_blind: l.smallBlind, big_blind: l.bigBlind, ante: l.ante,
      duration_seconds: l.durationSeconds, is_break: l.isBreak, break_duration_seconds: l.breakDurationSeconds,
      reentry_closes: l.reentryCloses, double_reentry_available: !!l.doubleReentryAvailable,
    })),
    poster: poster ? {
      ...makeEventTemplate(poster.title, poster, poster.id),
      freeEntryForWomen: poster.freeEntryForWomen,
      freePassExcluded: poster.freePassExcluded,
      inviteOnly: poster.inviteOnly, seasonTopExcluded: poster.seasonTopExcluded,
    } : null,
  });
}
export type GameTemplate = { id: string; name: string; config: ReturnType<typeof gameSnapshot> };
