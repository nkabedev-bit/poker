import { dispatchDecemberInvitations } from "@/lib/events/december-final";
import { createClient } from "@supabase/supabase-js";
import { NextResponse } from "next/server";
import { notifyClientUser } from "@/lib/client-bot/notify";
import { syncAchievementSpins } from "@/lib/battle-pass/achievement-spins";
import { sendWheelAdminDigest, sendWheelPrizeNotices } from "@/lib/battle-pass/prize-notices";
import { formatPassGrantNotice, loadActivePasses } from "@/lib/free-entries/passes";
import { getServerEnv } from "@/lib/env";

export const maxDuration = 60;

const notifications = {
  3: "Поздравляем! Вы выполнили три задания Боевого пропуска. Вам доступен один спин в «Колесе удачи».",
  6: "Поздравляем! Вы выполнили шесть заданий Боевого пропуска и получили 15 очков в рейтинг Series.",
  9: "Поздравляем! Вы выполнили девять заданий Боевого пропуска и получили две проходки на турниры. Они уже в вашем профиле.",
};

type PendingReward = {
  account_id: string;
  week_start: string;
  milestone: keyof typeof notifications;
  attempts: number;
};

export async function POST(request: Request) {
  const env = getServerEnv();
  if (!env.CRON_SECRET || request.headers.get("authorization") !== `Bearer ${env.CRON_SECRET}`) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  const supabase = createClient(env.NEXT_PUBLIC_SUPABASE_URL, env.SUPABASE_SERVICE_ROLE_KEY);
  // The minute tick retries unclaimed invitations after network failures or a restart.
  await dispatchDecemberInvitations(supabase);
  // The noon report must not wait behind the player notification queue.
  let digestFailed = false;
  try {
    await sendWheelAdminDigest(supabase);
  } catch (error) {
    digestFailed = true;
    console.error("Could not claim wheel admin digest", error);
  }
  try {
    const awarded = await supabase.rpc("award_battle_pass_rewards");
    if (awarded.error) throw awarded.error;

    const claimed = await supabase.rpc("claim_battle_pass_notifications");
    if (claimed.error) throw claimed.error;

    for (const reward of (claimed.data ?? []) as PendingReward[]) {
      let message = notifications[reward.milestone];
      if (reward.milestone === 9) {
        const activePasses = await loadActivePasses(supabase, { id: reward.account_id });
        const newPasses = activePasses.filter((pass) => pass.kind === "new");
        const latestExpiresAt = newPasses[newPasses.length - 1]?.expiresAt ?? null;
        message = formatPassGrantNotice({
          baseMessage: message,
          expiresAt: latestExpiresAt,
          newCount: newPasses.length,
        });
      }
      if (!await notifyClientUser(supabase, reward.account_id, message)) continue;

      const { error } = await supabase.from("battle_pass_rewards")
        .update({ notified_at: new Date().toISOString() })
        .eq("account_id", reward.account_id)
        .eq("week_start", reward.week_start)
        .eq("milestone", reward.milestone)
        .eq("notification_attempts", reward.attempts);
      if (error) throw error;
    }

    await sendWheelPrizeNotices(supabase);
    await syncAchievementSpins(supabase);
    if (digestFailed) return NextResponse.json({ error: "Wheel digest failed" }, { status: 500 });
    return NextResponse.json({ ok: true });
  } catch (error) {
    console.error("Battle Pass cron failed", error);
    return NextResponse.json({ error: "Battle Pass task failed" }, { status: 500 });
  }
}
