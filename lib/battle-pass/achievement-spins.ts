import "server-only";

import type { SupabaseClient } from "@supabase/supabase-js";
import {
  readClubAchievements,
  readClubAchievementsAt,
  type ClubAchievements,
} from "@/lib/players/achievement-holders";

function earnedByAccount({ holders }: ClubAchievements) {
  const byAccount = new Map<string, Set<string>>();

  for (const [achievement, players] of Object.entries(holders)) {
    for (const { accountId } of players) {
      if (!accountId) continue;
      const earned = byAccount.get(accountId) ?? new Set<string>();
      earned.add(achievement);
      byAccount.set(accountId, earned);
    }
  }

  return [...byAccount].map(([account_id, earned]) => ({ account_id, earned_ids: [...earned] }));
}

let lastSynced: ClubAchievements | null = null;

export async function syncAchievementSpins(supabase: SupabaseClient) {
  const { data: rollout, error } = await supabase.from("lucky_wheel_achievement_rollout").select("id").maybeSingle();
  if (error) throw error;

  let starting: ClubAchievements | null = null;
  if (!rollout) {
    const launch = await supabase.rpc("battle_pass_launch");
    if (launch.error) throw launch.error;
    if (!launch.data || Date.parse(launch.data) > Date.now()) return;
    starting = await readClubAchievementsAt(supabase, launch.data);
  }

  const current = await readClubAchievements(supabase);
  if (rollout && current === lastSynced) return;

  const synced = await supabase.rpc("sync_lucky_wheel_achievements", {
    p_starting: starting ? earnedByAccount(starting) : null,
    p_current: earnedByAccount(current),
  });
  if (synced.error) throw synced.error;
  lastSynced = current;
}
