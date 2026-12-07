import "server-only";

import type { SupabaseClient } from "@supabase/supabase-js";
import { notifyClientUser } from "@/lib/client-bot/notify";
import { createBot } from "@/lib/telegram/bot-client";

const headAdminId = 384428007;
const physicalPrizes: Record<string, string> = {
  socks: "клубные носки", shirt: "клубная футболка", hoodie: "именная толстовка", deck: "колода карт",
};

type Notice = {
  draw_id: string;
  recipient: "admin" | "player";
  attempts: number;
  account_id: string | null;
  player_name: string | null;
  prize: string;
};

export function hasWheelPrizeNotice(prize: unknown) {
  return prize === "track" || (typeof prize === "string" && Object.hasOwn(physicalPrizes, prize));
}

export async function sendWheelPrizeNotices(supabase: SupabaseClient, draw?: { accountId: string; requestId: string }) {
  const { data, error } = await supabase.rpc("claim_lucky_wheel_notices", draw
    ? { p_account: draw.accountId, p_request: draw.requestId } : {});
  if (error) throw error;

  const adminToken = process.env.TELEGRAM_BOT_TOKEN;
  const admin = adminToken ? createBot(adminToken) : null;
  for (const notice of (data ?? []) as Notice[]) {
    try {
      const prize = physicalPrizes[notice.prize];
      if (notice.recipient === "admin") {
        if (!admin || !prize) continue;
        const name = notice.player_name?.trim() || "Игрок без ника";
        await admin.api.sendMessage(headAdminId, `Колесо удачи\nИгрок ${name} выиграл приз — ${prize}.\nНомер выигрыша ${notice.draw_id}`);
      } else {
        const message = notice.prize === "track"
          ? "Поздравляем! Вы выиграли возможность выбрать трек на ближайшую игру. Отправьте /music в этом боте или покажите это сообщение флору в клубе."
          : `Поздравляем! Ваш выигрыш — ${prize}. Скоро выдадим приз в клубе.`;
        if (!await notifyClientUser(supabase, notice.account_id, message)) continue;
      }

      const saved = await supabase.from("lucky_wheel_notices").update({ sent_at: new Date().toISOString() })
        .eq("draw_id", notice.draw_id).eq("recipient", notice.recipient).eq("attempts", notice.attempts);
      if (saved.error) throw saved.error;
    } catch (issue) {
      console.error("Could not deliver wheel prize notice", { drawId: notice.draw_id, recipient: notice.recipient, issue });
    }
  }
}
