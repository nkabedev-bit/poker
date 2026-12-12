import { addMinutesToMoscowLocal } from "@/lib/events/templates";
import { lateEntryStageOptions } from "@/lib/events/late-entry";
import type { GameTemplate } from "./templates";

export function posterDefaults(template: GameTemplate) {
  const c = template.config;
  const p = c.poster;
  const minutes = p ? p.lateEntryMinutes : c.minutes;
  return {
    gameTemplate: template.id, title: p?.title || c.title, startingStack: String(c.stack),
    buyIn: String(c.settings.buyIn), duoBuyIn: p && p.duoBuyIn == null ? "" : String(c.settings.duoBuyIn),
    maxPlayers: String(p?.maxPlayers ?? c.settings.tablesCount * c.settings.maxPlayersPerTable),
    maxDuoTickets: String(p?.maxDuoTickets ?? ""), lateEntryStage: p?.lateEntryStage ?? (minutes ? "legacy" : ""),
    lateEntryUntil: "", freeEntryForWomen: !!p?.freeEntryForWomen, freePassExcluded: !!p?.freePassExcluded,
    inviteOnly: !!p?.inviteOnly, seasonTopExcluded: String(p?.seasonTopExcluded ?? ""),
    rulesText: p?.rulesText ?? "", featuresText: p?.featuresText ?? "", venueAddress: p?.venueAddress ?? "",
    badge: p?.badge ?? "", posterUrl: p?.posterUrl ?? "",
  };
}

export function gameDeadline(c: GameTemplate["config"] | undefined, startsAt: string, previous: string) {
  const minutes = c?.poster ? c.poster.lateEntryMinutes : c?.minutes;
  return minutes && startsAt ? addMinutesToMoscowLocal(startsAt, minutes) : previous;
}

export function levelChoices(levels: GameTemplate["config"]["levels"]) {
  return lateEntryStageOptions(levels.map(l => ({
    smallBlind: l.small_blind, bigBlind: l.big_blind, isBreak: l.is_break,
    durationSeconds: l.duration_seconds, breakDurationSeconds: l.break_duration_seconds,
  })));
}
