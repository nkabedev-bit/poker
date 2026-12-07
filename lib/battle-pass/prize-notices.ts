import "server-only";

import type { SupabaseClient } from "@supabase/supabase-js";
import { notifyClientUser } from "@/lib/client-bot/notify";
import { createBot } from "@/lib/telegram/bot-client";

const headAdminId = 384428007;
const physicalPrizeOrder = ["socks", "shirt", "hoodie", "deck"] as const;
type PhysicalPrize = (typeof physicalPrizeOrder)[number];

const physicalPrizes: Record<PhysicalPrize, string> = {
  socks: "клубные носки",
  shirt: "клубная футболка",
  hoodie: "именная толстовка",
  deck: "колода карт",
};

const digestPrizeTitles: Record<PhysicalPrize, string> = {
  socks: "Клубные носки",
  shirt: "Клубная футболка",
  hoodie: "Именная толстовка",
  deck: "Колода карт",
};

const moscowDayMonth = new Intl.DateTimeFormat("ru-RU", {
  timeZone: "Europe/Moscow",
  day: "2-digit",
  month: "2-digit",
});

type Notice = {
  draw_id: string;
  recipient: "admin" | "player";
  attempts: number;
  account_id: string | null;
  player_name: string | null;
  prize: string;
};

export type WheelAdminDigestPrize = {
  draw_id: string;
  player_name: string | null;
  prize: string;
};

export type WheelAdminDigest = {
  period_start: string;
  period_end: string;
  attempts: number;
  prizes: WheelAdminDigestPrize[];
};

function isPhysicalPrize(prize: unknown): prize is PhysicalPrize {
  return typeof prize === "string" && Object.hasOwn(physicalPrizes, prize);
}

export function hasWheelPrizeNotice(prize: unknown) {
  return prize === "track" || isPhysicalPrize(prize);
}

export function formatWheelAdminDigest(digest: Pick<WheelAdminDigest, "period_start" | "period_end" | "prizes">) {
  const sections: string[] = [];

  for (const key of physicalPrizeOrder) {
    const winners = digest.prizes.filter((item) => item.prize === key);
    if (winners.length === 0) continue;

    const counts = new Map<string, number>();
    for (const item of winners) {
      const name = item.player_name?.trim() || "Игрок без ника";
      counts.set(name, (counts.get(name) ?? 0) + 1);
    }

    const lines = Array.from(counts, ([name, count]) => (count > 1 ? `• ${name} ×${count}` : `• ${name}`));
    sections.push(`${digestPrizeTitles[key]} (${winners.length}):\n${lines.join("\n")}`);
  }

  if (sections.length === 0) return null;

  const startLabel = moscowDayMonth.format(new Date(digest.period_start));
  const endLabel = moscowDayMonth.format(new Date(digest.period_end));
  return `Колесо удачи — призы к выдаче (${startLabel} 12:00 – ${endLabel} 12:00)\n\n${sections.join("\n\n")}`;
}

export async function sendWheelPrizeNotices(supabase: SupabaseClient, draw?: { accountId: string; requestId: string }) {
  const { data, error } = await supabase.rpc("claim_lucky_wheel_notices", draw
    ? { p_account: draw.accountId, p_request: draw.requestId } : {});
  if (error) throw error;

  for (const notice of (data ?? []) as Notice[]) {
    if (notice.recipient !== "player") continue;
    try {
      const message = notice.prize === "track"
        ? "Поздравляем! Вы выиграли возможность выбрать трек на ближайшую игру. Отправьте /music в этом боте или покажите это сообщение флору в клубе."
        : isPhysicalPrize(notice.prize)
          ? `Поздравляем! Ваш выигрыш — ${physicalPrizes[notice.prize]}. Скоро выдадим приз в клубе.`
          : null;
      if (!message) continue;
      if (!await notifyClientUser(supabase, notice.account_id, message)) continue;

      const saved = await supabase.from("lucky_wheel_notices").update({ sent_at: new Date().toISOString() })
        .eq("draw_id", notice.draw_id).eq("recipient", notice.recipient).eq("attempts", notice.attempts);
      if (saved.error) throw saved.error;
    } catch (issue) {
      console.error("Could not deliver wheel prize notice", { drawId: notice.draw_id, recipient: notice.recipient, issue });
    }
  }
}

export async function sendWheelAdminDigest(supabase: SupabaseClient) {
  const { data, error } = await supabase.rpc("claim_lucky_wheel_admin_digest");
  if (error) throw error;

  const digest = ((data ?? []) as WheelAdminDigest[])[0];
  if (!digest) return false;

  const message = formatWheelAdminDigest(digest);
  const adminToken = process.env.TELEGRAM_BOT_TOKEN;
  if (!message || !adminToken) return false;

  try {
    const admin = createBot(adminToken);
    await admin.api.sendMessage(headAdminId, message);

    const saved = await supabase.from("lucky_wheel_admin_digests")
      .update({ sent_at: new Date().toISOString() })
      .eq("period_end", digest.period_end)
      .eq("attempts", digest.attempts);
    if (saved.error) throw saved.error;
    return true;
  } catch (issue) {
    console.error("Could not deliver wheel admin digest", { periodEnd: digest.period_end, issue });
    return false;
  }
}
