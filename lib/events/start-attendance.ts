import "server-only";

import type { SupabaseClient } from "@supabase/supabase-js";
import { after } from "next/server";
import { getClientBot, sendToChats } from "@/lib/client-bot/broadcast";
import { createSupabaseAdminClient } from "@/lib/supabase/admin";
import { getEvent } from "@/lib/events/store";
import { announceWaitlistOffer, offerFreedSeats } from "@/lib/events/waitlist-offers";

type Recipient = { token: string; chat_id: number; title: string };

export function scheduleStartAttendance(gameId: string) {
  after(async () => {
    try {
      const bot = getClientBot();
      if (!bot) return;
      const { data, error } = await createSupabaseAdminClient().rpc("claim_start_attendance", {
        p_game: gameId,
      });
      if (error) throw error;
      const recipients = new Map((data as Recipient[]).map(row => [Number(row.chat_id), row]));
      await sendToChats([...recipients.keys()], chatId => {
        const { token, title } = recipients.get(chatId)!;
        return bot.api.sendMessage(chatId,
          `Мы начали! Подскажите, пожалуйста, придёте ли вы на турнир «${title}»?`,
          { reply_markup: { inline_keyboard: [[
            { text: "Да", callback_data: `arrival:yes:${token}` },
            { text: "Нет", callback_data: `arrival:no:${token}` },
          ]] } },
        );
      });
    } catch (error) {
      console.error("Could not send tournament start questions", { gameId, error });
    }
  });
}

export function parseStartAttendance(data?: string) {
  const match = /^arrival:(yes|no):([a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12})$/.exec(data ?? "");
  return match ? { coming: match[1] === "yes", token: match[2] } : null;
}

export async function answerStartAttendance(
  supabase: SupabaseClient,
  telegramId: number,
  answer: { coming: boolean; token: string },
) {
  const { data: eventId, error } = await supabase.rpc("answer_start_attendance", {
    p_token: answer.token, p_telegram: telegramId, p_coming: answer.coming,
  });
  if (error) throw error;
  if (!eventId) return null;
  if (answer.coming) return "Спасибо! Место за вами. Ждём вас!";

  after(async () => {
    try {
      const event = await getEvent(supabase, eventId);
      if (!event) return;
      for (const offer of await offerFreedSeats(supabase, event)) {
        await announceWaitlistOffer(supabase, event, offer);
      }
    } catch (error) {
      console.error("Could not offer the released seat", { eventId, error });
    }
  });
  after(async () => {
    try {
      const { syncCancellationsSheet } = await import("@/lib/google-sheets");
      await syncCancellationsSheet(supabase);
    } catch (error) {
      console.error("Failed to sync cancellations", error);
    }
  });
  return "Спасибо, что предупредили! Бронь отменена.";
}
