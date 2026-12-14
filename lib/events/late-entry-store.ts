import { gameQuery } from "@/lib/games/scope";
import "server-only";

import type { SupabaseClient } from "@supabase/supabase-js";
import { lateEntryStageOptions, type LateEntryWindow } from "@/lib/events/late-entry";
import { isUpcomingEvent, type TournamentEvent } from "@/lib/events/types";

export async function listLateEntryStageOptions(supabase: SupabaseClient) {
  const { data: tournament, error: tournamentError } = await gameQuery(supabase, "id", true).maybeSingle();
  if (tournamentError) throw tournamentError;
  if (!tournament) return [];

  const { data, error } = await supabase.from("blind_levels")
    .select("small_blind, big_blind, duration_seconds, break_duration_seconds, is_break")
    .eq("tournament_id", tournament.id).order("level_order");
  if (error) throw error;
  return lateEntryStageOptions((data ?? []).map((level) => ({
    smallBlind: level.small_blind,
    bigBlind: level.big_blind,
    durationSeconds: level.duration_seconds,
    breakDurationSeconds: level.break_duration_seconds,
    isBreak: level.is_break,
  })));
}

export async function readLateEntryWindows(
  supabase: SupabaseClient,
  events: Pick<TournamentEvent, "id" | "lateEntryStage">[],
): Promise<Record<string, LateEntryWindow>> {
  const ids = events.filter((event) => event.lateEntryStage).map((event) => event.id);
  if (!ids.length) return {};

  const { data, error } = await supabase.rpc("get_event_late_entry_windows", { p_event_ids: ids });
  if (error) throw error;
  return (data ?? {}) as Record<string, LateEntryWindow>;
}

export async function canRegisterForEvent(supabase: SupabaseClient, event: TournamentEvent, now = new Date()) {
  const windows = await readLateEntryWindows(supabase, [event]);
  return isUpcomingEvent(event, now, windows[event.id] ?? null);
}
