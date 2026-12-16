import { GrammyError, InputFile, type Api } from "grammy";
import type { PollAnswer } from "grammy/types";
import type { SupabaseClient } from "@supabase/supabase-js";
import { moscowLocalToUtcISO, utcISOToMoscowLocal } from "@/lib/client-bot/schedule-time";
import {
  renderStaffAvailabilityImage,
  type StaffScheduleData,
  type StaffScheduleRow,
} from "@/lib/admin-bot/staff-availability-image";
import { readRole, type TmaRole } from "@/lib/tma/roles";

export const HEAD_ADMIN_ID = 384428007;

export class StaffNotOnRosterError extends Error {}

export type StaffMember = {
  telegramId: number;
  name: string;
  role: TmaRole;
};

export async function loadSchedulableStaff(supabase: SupabaseClient): Promise<StaffMember[]> {
  const { data, error } = await supabase
    .from("staff_availability_roster")
    .select("telegram_id, name, role");
  if (error) throw error;

  return (data ?? [])
    .map((row) => {
      const telegramId = Number(row.telegram_id);
      return {
        telegramId,
        name: (typeof row.name === "string" && row.name.trim()) || String(telegramId),
        role: readRole(telegramId, row.role),
      };
    })
    .sort((a, b) => a.name.localeCompare(b.name, "ru"));
}
const question = "Добрый день! Отметьте, пожалуйста, в какие дни на этой неделе вы готовы выйти на смену?";
const days = ["Среда", "Четверг", "Пятница", "Суббота", "Воскресенье"];
const shortDays = ["Ср", "Чт", "Пт", "Сб", "Вс"];
const pollsTable = "staff_availability_polls";
const summariesTable = "staff_availability_summaries";
const dateFormat = new Intl.DateTimeFormat("ru-RU", {
  day: "2-digit",
  month: "2-digit",
  timeZone: "UTC",
});

type PollApi = Pick<Api, "sendPoll">;
export type SendPhotoAdmin = (chatId: number, photo: InputFile, caption: string) => Promise<unknown>;
export type RenderScheduleImage = (schedule: StaffScheduleData) => Promise<Uint8Array>;

function dateInWeek(week: string, offset: number) {
  const date = new Date(week);
  date.setUTCDate(date.getUTCDate() + offset);
  return date;
}

function formatWeekRange(week: string) {
  return `${dateFormat.format(dateInWeek(week, 2))}–${dateFormat.format(dateInWeek(week, 6))}`;
}

export function getMoscowWeekMonday(now: Date = new Date()): string {
  const localDay = utcISOToMoscowLocal(now.toISOString()).slice(0, 10);
  const date = new Date(`${localDay}T00:00:00Z`);
  const dayOfWeek = date.getUTCDay(); // 0 = Sun, 1 = Mon, ..., 6 = Sat
  const diffToMonday = dayOfWeek === 0 ? -6 : 1 - dayOfWeek;
  date.setUTCDate(date.getUTCDate() + diffToMonday);
  return date.toISOString().slice(0, 10);
}

export function isValidWeekMonday(weekOf: string): boolean {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(weekOf)) return false;
  const date = new Date(`${weekOf}T00:00:00Z`);
  if (Number.isNaN(date.getTime()) || date.toISOString().slice(0, 10) !== weekOf) return false;
  return date.getUTCDay() === 1;
}

function canUseClientBot(error: unknown) {
  return error instanceof GrammyError && (
    error.error_code === 403 ||
    (error.error_code === 400 && error.description.includes("chat not found"))
  );
}

function normalizeSelectedDays(optionIds: number[]) {
  return [...new Set(optionIds)]
    .filter((index) => Number.isInteger(index) && index >= 0 && index < days.length)
    .sort((a, b) => a - b);
}

export async function loadStaffSchedule(
  supabase: SupabaseClient,
  weekOf: string,
  preloadedStaff?: StaffMember[],
): Promise<StaffScheduleData> {
  const staff = preloadedStaff ?? (await loadSchedulableStaff(supabase));
  const staffIds = staff.map((member) => member.telegramId);

  let polls: Array<{ telegram_id: unknown; last_update_id: unknown; selected_days: unknown }> = [];
  if (staffIds.length > 0) {
    const { data, error: pollsError } = await supabase
      .from(pollsTable)
      .select("telegram_id, last_update_id, selected_days")
      .eq("week_of", weekOf)
      .in("telegram_id", staffIds);
    if (pollsError) throw pollsError;
    polls = data ?? [];
  }

  const pollByUser = new Map<number, { last_update_id: number | null; selected_days: number[] | null }>();
  for (const row of polls) {
    pollByUser.set(Number(row.telegram_id), {
      last_update_id: row.last_update_id !== null && row.last_update_id !== undefined ? Number(row.last_update_id) : null,
      selected_days: Array.isArray(row.selected_days) ? row.selected_days.map(Number) : null,
    });
  }

  const rows: StaffScheduleRow[] = staff.map((member): StaffScheduleRow => {
    const poll = pollByUser.get(member.telegramId);
    if (!poll || (poll.last_update_id === null && poll.selected_days === null)) {
      return { telegramId: member.telegramId, name: member.name, status: "pending", selectedDays: [] };
    }
    if (poll.selected_days === null) {
      return { telegramId: member.telegramId, name: member.name, status: "unknown", selectedDays: [] };
    }
    const selectedDays = normalizeSelectedDays(poll.selected_days);
    return {
      telegramId: member.telegramId,
      name: member.name,
      status: selectedDays.length > 0 ? "answered" : "withdrawn",
      selectedDays,
    };
  });

  const answeredCount = rows.filter((row) => row.status !== "pending").length;
  const scheduleDays = days.map((full, index) => ({
    full,
    short: shortDays[index],
    date: dateFormat.format(dateInWeek(weekOf, index + 2)),
  }));

  return {
    weekOf,
    datesRange: formatWeekRange(weekOf),
    days: scheduleDays,
    rows,
    answeredCount,
    totalCount: staff.length,
  };
}

export async function dispatchStaffAvailability(
  supabase: SupabaseClient,
  adminBot: PollApi,
  clientBot: PollApi | null,
  now: Date,
  sendPhoto?: SendPhotoAdmin,
  renderImage: RenderScheduleImage = renderStaffAvailabilityImage,
) {
  const local = utcISOToMoscowLocal(now.toISOString());
  const week = local.slice(0, 10);
  const time = local.slice(11);
  const result = { sent: 0, skipped: 0, failed: 0, summarySent: false };
  if (new Date(week).getUTCDay() !== 1 || time < "12:00") return result;

  const nextMonday = dateInWeek(week, 7).toISOString().slice(0, 10);
  const options = {
    is_anonymous: false,
    allows_multiple_answers: true,
    close_date: Date.parse(moscowLocalToUtcISO(`${nextMonday}T00:00`)) / 1000,
  };

  const staff = await loadSchedulableStaff(supabase);
  if (staff.length === 0) return result;

  await Promise.all(staff.map(async ({ telegramId }) => {
    try {
      // The app may have saved days for this week before the Monday poll.
      const { data: claimed, error: claimError } = await supabase.rpc("claim_staff_availability_poll", {
        p_week_of: week, p_telegram_id: telegramId,
      });
      if (claimError) throw claimError;
      if (!claimed) {
        result.skipped += 1;
        return;
      }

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
            .update({ poll_claimed_at: null })
            .eq("week_of", week).eq("telegram_id", telegramId).is("poll_id", null);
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

  if (time >= "16:00" && sendPhoto) {
    try {
      const { error: claimError } = await supabase.from(summariesTable)
        .insert({ week_of: week, reason: "deadline" });
      if (claimError?.code === "23505") {
        return result;
      }
      if (claimError) throw claimError;

      try {
        const schedule = await loadStaffSchedule(supabase, week);
        const png = await renderImage(schedule);
        const caption = schedule.answeredCount >= schedule.totalCount
          ? `Смены ${schedule.datesRange} · все заполнили (${schedule.answeredCount}/${schedule.totalCount})`
          : `Смены ${schedule.datesRange} · дедлайн 16:00 (ответили ${schedule.answeredCount} из ${schedule.totalCount})`;
        await sendPhoto(HEAD_ADMIN_ID, new InputFile(png, `shifts-${week}.png`), caption);
        result.summarySent = true;
      } catch (error) {
        const { error: releaseError } = await supabase.from(summariesTable)
          .delete().eq("week_of", week).eq("reason", "deadline");
        if (releaseError) console.error("Could not release staff summary claim", releaseError);
        throw error;
      }
    } catch (error) {
      console.error("Could not send staff availability deadline summary", { week, error });
      result.failed += 1;
    }
  }

  return result;
}

export async function notifyStaffAvailability(
  supabase: SupabaseClient,
  answer: Pick<PollAnswer, "poll_id" | "option_ids" | "user">,
  updateId: number,
  sendPhoto: SendPhotoAdmin,
  renderImage: RenderScheduleImage = renderStaffAvailabilityImage,
) {
  const user = answer.user;
  if (!user) return;

  const { data: poll, error: pollError } = await supabase.from(pollsTable)
    .select("week_of, last_update_id, selected_days")
    .eq("poll_id", answer.poll_id).eq("telegram_id", user.id).maybeSingle();
  if (pollError) throw pollError;
  if (!poll || (poll.last_update_id !== null && poll.last_update_id >= updateId)) return;
  if (poll.last_update_id === null && answer.option_ids.length === 0) return;

  const staff = await loadSchedulableStaff(supabase);
  if (!staff.some((member) => member.telegramId === user.id)) return;
  const selectedDays = normalizeSelectedDays(answer.option_ids);

  const { data: claimed, error: claimError } = await supabase.from(pollsTable)
    .update({ last_update_id: updateId, selected_days: selectedDays })
    .eq("poll_id", answer.poll_id)
    .or(`last_update_id.is.null,last_update_id.lt.${updateId}`)
    .select("poll_id").maybeSingle();
  if (claimError) throw claimError;
  if (!claimed) return;

  const rollbackPoll = async () => {
    const { error: releaseError } = await supabase.from(pollsTable)
      .update({ last_update_id: poll.last_update_id, selected_days: poll.selected_days })
      .eq("poll_id", answer.poll_id).eq("last_update_id", updateId);
    if (releaseError) console.error("Could not release staff poll answer", releaseError);
  };

  try {
    const { data: existingSummary, error: summaryError } = await supabase.from(summariesTable)
      .select("week_of")
      .eq("week_of", poll.week_of)
      .maybeSingle();
    if (summaryError) throw summaryError;

    const schedule = await loadStaffSchedule(supabase, poll.week_of, staff);

    if (existingSummary) {
      const row = schedule.rows.find((entry) => entry.telegramId === user.id);
      const name = row?.name || [user.first_name, user.last_name].filter(Boolean).join(" ");
      const selectedLabels = days.filter((_, index) => selectedDays.includes(index));
      const availability = selectedLabels.length
        ? `Может выйти — ${selectedLabels.join(", ").toLowerCase()}.`
        : "Все отметки сняты.";
      const png = await renderImage(schedule);
      await sendPhoto(
        HEAD_ADMIN_ID,
        new InputFile(png, `shifts-${poll.week_of}.png`),
        `Смены ${schedule.datesRange} · изменение: ${name}\n${availability}`,
      );
      return;
    }

    if (schedule.answeredCount < schedule.totalCount) return;

    const { error: summaryClaimError } = await supabase.from(summariesTable)
      .insert({ week_of: poll.week_of, reason: "all_answered" });
    if (summaryClaimError?.code === "23505") return;
    if (summaryClaimError) throw summaryClaimError;

    try {
      const png = await renderImage(schedule);
      await sendPhoto(
        HEAD_ADMIN_ID,
        new InputFile(png, `shifts-${poll.week_of}.png`),
        `Смены ${schedule.datesRange} · все заполнили (${schedule.answeredCount}/${schedule.totalCount})`,
      );
    } catch (error) {
      const { error: releaseSummaryError } = await supabase.from(summariesTable)
        .delete().eq("week_of", poll.week_of).eq("reason", "all_answered");
      if (releaseSummaryError) console.error("Could not release staff summary claim", releaseSummaryError);
      throw error;
    }
  } catch (error) {
    await rollbackPoll();
    throw error;
  }
}

export async function updateStaffAvailabilityFromApp(
  supabase: SupabaseClient,
  params: {
    telegramId: number;
    weekOf: string;
    selectedDays: number[];
  },
): Promise<{ schedule: StaffScheduleData; selectedDays: number[] }> {
  const { telegramId, weekOf } = params;
  if (!isValidWeekMonday(weekOf)) {
    throw new Error("Invalid weekOf: expected Monday YYYY-MM-DD");
  }
  const staff = await loadSchedulableStaff(supabase);
  if (!staff.some((member) => member.telegramId === telegramId)) {
    throw new StaffNotOnRosterError("Employee is not in the shift schedule roster");
  }

  const selectedDays = normalizeSelectedDays(params.selectedDays);

  const { data: existing, error: readError } = await supabase
    .from(pollsTable)
    .select("week_of")
    .eq("week_of", weekOf)
    .eq("telegram_id", telegramId)
    .maybeSingle();
  if (readError) throw readError;

  if (existing) {
    const { error: updateError } = await supabase
      .from(pollsTable)
      .update({ selected_days: selectedDays })
      .eq("week_of", weekOf)
      .eq("telegram_id", telegramId);
    if (updateError) throw updateError;
  } else {
    const { error: insertError } = await supabase
      .from(pollsTable)
      .insert({ week_of: weekOf, telegram_id: telegramId, selected_days: selectedDays });
    if (insertError?.code === "23505") {
      const { error: retryError } = await supabase
        .from(pollsTable)
        .update({ selected_days: selectedDays })
        .eq("week_of", weekOf)
        .eq("telegram_id", telegramId);
      if (retryError) throw retryError;
    } else if (insertError) {
      throw insertError;
    }
  }

  const schedule = await loadStaffSchedule(supabase, weekOf, staff);
  return { schedule, selectedDays };
}

export async function syncStaffAvailabilitySummaryPhoto(
  supabase: SupabaseClient,
  params: {
    telegramId: number;
    weekOf: string;
    selectedDays: number[];
    schedule?: StaffScheduleData;
  },
  sendPhoto: SendPhotoAdmin,
  renderImage: RenderScheduleImage = renderStaffAvailabilityImage,
) {
  const { telegramId, weekOf } = params;
  const selectedDays = normalizeSelectedDays(params.selectedDays);

  const { data: existingSummary, error: summaryError } = await supabase
    .from(summariesTable)
    .select("week_of")
    .eq("week_of", weekOf)
    .maybeSingle();
  if (summaryError) throw summaryError;

  const schedule = params.schedule ?? (await loadStaffSchedule(supabase, weekOf));

  if (existingSummary) {
    const row = schedule.rows.find((entry) => entry.telegramId === telegramId);
    const name = row?.name || String(telegramId);
    const selectedLabels = days.filter((_, index) => selectedDays.includes(index));
    const availability = selectedLabels.length
      ? `Может выйти — ${selectedLabels.join(", ").toLowerCase()}.`
      : "Все отметки сняты.";
    const png = await renderImage(schedule);
    await sendPhoto(
      HEAD_ADMIN_ID,
      new InputFile(png, `shifts-${weekOf}.png`),
      `Смены ${schedule.datesRange} · изменение: ${name}\n${availability}`,
    );
    return;
  }

  if (schedule.answeredCount < schedule.totalCount) return;

  const { error: summaryClaimError } = await supabase
    .from(summariesTable)
    .insert({ week_of: weekOf, reason: "all_answered" });
  if (summaryClaimError?.code === "23505") return;
  if (summaryClaimError) throw summaryClaimError;

  try {
    const png = await renderImage(schedule);
    await sendPhoto(
      HEAD_ADMIN_ID,
      new InputFile(png, `shifts-${weekOf}.png`),
      `Смены ${schedule.datesRange} · все заполнили (${schedule.answeredCount}/${schedule.totalCount})`,
    );
  } catch (error) {
    const { error: releaseSummaryError } = await supabase
      .from(summariesTable)
      .delete()
      .eq("week_of", weekOf)
      .eq("reason", "all_answered");
    if (releaseSummaryError) console.error("Could not release staff summary claim", releaseSummaryError);
    throw error;
  }
}

export async function buildCurrentStaffAvailabilityPhoto(
  supabase: SupabaseClient,
  renderImage: RenderScheduleImage = renderStaffAvailabilityImage,
) {
  const { data: latest, error } = await supabase.from(pollsTable)
    .select("week_of")
    .order("week_of", { ascending: false })
    .limit(1)
    .maybeSingle();
  if (error) throw error;
  if (!latest?.week_of) return null;

  const schedule = await loadStaffSchedule(supabase, latest.week_of);
  const png = await renderImage(schedule);
  return {
    weekOf: schedule.weekOf,
    photo: new InputFile(png, `shifts-${schedule.weekOf}.png`),
    caption: `Смены ${schedule.datesRange} · ответили ${schedule.answeredCount} из ${schedule.totalCount}`,
  };
}
