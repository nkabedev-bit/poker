import { GrammyError, type Api } from "grammy";
import type { PollAnswer } from "grammy/types";
import type { SupabaseClient } from "@supabase/supabase-js";
import { moscowLocalToUtcISO, utcISOToMoscowLocal } from "@/lib/client-bot/schedule-time";

const staffIds = [5699661824, 449127805, 773271508, 757715517, 5079025064, 945913292, 1013152381, 947547907];
const headAdminId = 384428007;
const question = "Добрый день! Отметьте, пожалуйста, в какие дни на этой неделе вы готовы выйти на смену?";
const days = ["Среда", "Четверг", "Пятница", "Суббота", "Воскресенье"];
const pollsTable = "staff_availability_polls";
const dateFormat = new Intl.DateTimeFormat("ru-RU", {
  day: "2-digit",
  month: "2-digit",
  timeZone: "UTC",
});

type PollApi = Pick<Api, "sendPoll">;
type NotifyAdmin = (chatId: number, message: string) => Promise<unknown>;

function dateInWeek(week: string, offset: number) {
  const date = new Date(week);
  date.setUTCDate(date.getUTCDate() + offset);
  return date;
}

function canUseClientBot(error: unknown) {
  return error instanceof GrammyError && (
    error.error_code === 403 ||
    (error.error_code === 400 && error.description.includes("chat not found"))
  );
}

export async function dispatchStaffAvailability(
  supabase: SupabaseClient,
  adminBot: PollApi,
  clientBot: PollApi | null,
  now: Date,
) {
  const local = utcISOToMoscowLocal(now.toISOString());
  const week = local.slice(0, 10);
  const result = { sent: 0, skipped: 0, failed: 0 };
  if (new Date(week).getUTCDay() !== 1 || local.slice(11) < "12:00") return result;

  const nextMonday = dateInWeek(week, 7).toISOString().slice(0, 10);
  const options = {
    is_anonymous: false,
    allows_multiple_answers: true,
    close_date: Date.parse(moscowLocalToUtcISO(`${nextMonday}T00:00`)) / 1000,
  };

  await Promise.all(staffIds.map(async (telegramId) => {
    try {
      const { error: claimError } = await supabase.from(pollsTable)
        .insert({ week_of: week, telegram_id: telegramId });
      if (claimError?.code === "23505") {
        result.skipped += 1;
        return;
      }
      if (claimError) throw claimError;

      const send = async () => {
        try {
          return await adminBot.sendPoll(telegramId, question, days, options);
        } catch (error) {
          if (!clientBot || !canUseClientBot(error)) throw error;
          return clientBot.sendPoll(telegramId, question, days, options);
        }
      };

      let poll;
      try {
        poll = (await send()).poll;
      } catch (error) {
        // A Bot API rejection can be retried. A lost HTTP response may already have sent the poll.
        if (error instanceof GrammyError) {
          const { error: releaseError } = await supabase.from(pollsTable)
            .delete().eq("week_of", week).eq("telegram_id", telegramId);
          if (releaseError) console.error("Could not release staff poll", releaseError);
        }
        throw error;
      }

      const { error: saveError } = await supabase.from(pollsTable).update({ poll_id: poll.id })
        .eq("week_of", week).eq("telegram_id", telegramId);
      if (saveError) throw saveError;
      result.sent += 1;
    } catch (error) {
      console.error("Could not send staff availability poll", { telegramId, error });
      result.failed += 1;
    }
  }));
  return result;
}

export async function notifyStaffAvailability(
  supabase: SupabaseClient,
  answer: Pick<PollAnswer, "poll_id" | "option_ids" | "user">,
  updateId: number,
  notifyAdmin: NotifyAdmin,
) {
  const user = answer.user;
  if (!user || !staffIds.includes(user.id)) return;

  const { data: poll, error: pollError } = await supabase.from(pollsTable)
    .select("week_of, last_update_id")
    .eq("poll_id", answer.poll_id).eq("telegram_id", user.id).maybeSingle();
  if (pollError) throw pollError;
  if (!poll || (poll.last_update_id !== null && poll.last_update_id >= updateId)) return;
  if (poll.last_update_id === null && answer.option_ids.length === 0) return;

  const { data: admin, error: adminError } = await supabase.from("tma_admins")
    .select("name").eq("telegram_id", user.id).maybeSingle();
  if (adminError) throw adminError;
  const name = admin?.name || [user.first_name, user.last_name].filter(Boolean).join(" ");
  const selected = days.filter((_, index) => answer.option_ids.includes(index));
  const dates = `${dateFormat.format(dateInWeek(poll.week_of, 2))}–${dateFormat.format(dateInWeek(poll.week_of, 6))}`;
  const availability = selected.length ? `Может выйти — ${selected.join(", ").toLowerCase()}.` : "Все отметки сняты.";

  const { data: claimed, error: claimError } = await supabase.from(pollsTable)
    .update({ last_update_id: updateId }).eq("poll_id", answer.poll_id)
    .or(`last_update_id.is.null,last_update_id.lt.${updateId}`)
    .select("poll_id").maybeSingle();
  if (claimError) throw claimError;
  if (!claimed) return;

  try {
    await notifyAdmin(headAdminId, `Смены ${dates}\n${name}\n${availability}`);
  } catch (error) {
    const { error: releaseError } = await supabase.from(pollsTable)
      .update({ last_update_id: poll.last_update_id })
      .eq("poll_id", answer.poll_id).eq("last_update_id", updateId);
    if (releaseError) console.error("Could not release staff poll answer", releaseError);
    throw error;
  }
}
