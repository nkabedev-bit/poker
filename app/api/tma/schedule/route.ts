import { after, NextResponse } from "next/server";
import type { SupabaseClient } from "@supabase/supabase-js";
import {
  getMoscowWeekMonday,
  isValidWeekMonday,
  loadSchedulableStaff,
  loadStaffSchedule,
  resolveScheduleWeekMonday,
  shiftScheduleWeekMonday,
  StaffNotOnRosterError,
  syncStaffAvailabilitySummaryPhoto,
  updateStaffAvailabilityFromApp,
} from "@/lib/admin-bot/staff-availability";
import { moscowLocalToUtcISO, utcISOToMoscowLocal } from "@/lib/client-bot/schedule-time";
import { createBot } from "@/lib/telegram/bot-client";
import { requireTmaAuth } from "@/lib/tma/require-auth";
import { type TmaRole } from "@/lib/tma/roles";

export const dynamic = "force-dynamic";

function addDaysToIsoDate(isoDate: string, offset: number): string {
  const date = new Date(`${isoDate}T00:00:00Z`);
  date.setUTCDate(date.getUTCDate() + offset);
  return date.toISOString().slice(0, 10);
}

async function loadPeriodEventTitles(
  supabase: SupabaseClient,
  firstIsoDate: string,
  lastIsoDate: string,
): Promise<Map<string, string[]>> {
  const endExclusive = addDaysToIsoDate(lastIsoDate, 1);
  const startIso = moscowLocalToUtcISO(`${firstIsoDate}T00:00`);
  const endIso = moscowLocalToUtcISO(`${endExclusive}T00:00`);

  const { data } = await supabase
    .from("tournament_events")
    .select("title, starts_at")
    .gte("starts_at", startIso)
    .lt("starts_at", endIso)
    .order("starts_at", { ascending: true });

  const byDay = new Map<string, string[]>();
  for (const row of data ?? []) {
    if (typeof row.starts_at !== "string" || typeof row.title !== "string") continue;
    const local = utcISOToMoscowLocal(row.starts_at);
    const dayKey = local.slice(0, 10);
    const time = local.slice(11, 16);
    const title = row.title.trim();
    if (!title) continue;
    const label = time ? `${title} · ${time}` : title;
    const existing = byDay.get(dayKey) ?? [];
    existing.push(label);
    byDay.set(dayKey, existing);
  }
  return byDay;
}

async function buildScheduleResponse(
  supabase: SupabaseClient,
  rawWeekOf: string,
  viewer: { userId: number | null; role: TmaRole },
  preloaded?: Awaited<ReturnType<typeof loadStaffSchedule>>,
) {
  const weekOf = resolveScheduleWeekMonday(rawWeekOf);
  const staff = await loadSchedulableStaff(supabase);
  const schedule = preloaded ?? (await loadStaffSchedule(supabase, weekOf, staff));
  const firstDayIso = schedule.days[0]?.isoDate ?? addDaysToIsoDate(schedule.weekOf, 2);
  const lastDayIso =
    schedule.days[schedule.days.length - 1]?.isoDate ?? addDaysToIsoDate(schedule.weekOf, 6);
  const eventTitles = await loadPeriodEventTitles(supabase, firstDayIso, lastDayIso).catch(
    () => new Map<string, string[]>(),
  );
  const roles = new Map<number, TmaRole>(staff.map((member) => [member.telegramId, member.role]));

  const currentWeekOf = resolveScheduleWeekMonday(getMoscowWeekMonday(new Date()));

  return {
    weekOf: schedule.weekOf,
    currentWeekOf,
    prevWeekOf: shiftScheduleWeekMonday(schedule.weekOf, -1),
    nextWeekOf: shiftScheduleWeekMonday(schedule.weekOf, 1),
    datesRange: schedule.datesRange,
    days: schedule.days.map((day, index) => {
      const isoDate = day.isoDate ?? addDaysToIsoDate(schedule.weekOf, index + 2);
      return {
        index,
        full: day.full,
        short: day.short,
        date: day.date,
        isoDate,
        eventTitles: eventTitles.get(isoDate) ?? [],
      };
    }),
    rows: schedule.rows.map((row) => ({
      ...row,
      role: roles.get(row.telegramId) ?? "dealer",
    })),
    answeredCount: schedule.answeredCount,
    totalCount: schedule.totalCount,
    viewer: {
      telegramId: viewer.userId,
      role: viewer.role,
      canEdit: viewer.userId !== null && roles.has(viewer.userId),
    },
  };
}

export async function GET(request: Request) {
  const auth = await requireTmaAuth(request);
  if (auth.error) return auth.error;

  const url = new URL(request.url);
  const requestedWeek = url.searchParams.get("weekOf") ?? getMoscowWeekMonday(new Date());
  if (!isValidWeekMonday(requestedWeek)) {
    return NextResponse.json({ error: "Некорректная неделя" }, { status: 400 });
  }
  const weekOf = resolveScheduleWeekMonday(requestedWeek);

  try {
    const payload = await buildScheduleResponse(auth.supabase, weekOf, auth);
    return NextResponse.json(payload);
  } catch (error) {
    console.error("Failed to load staff schedule", error);
    return NextResponse.json({ error: "Не удалось загрузить график" }, { status: 500 });
  }
}

export async function PUT(request: Request) {
  const auth = await requireTmaAuth(request);
  if (auth.error) return auth.error;

  if (auth.userId === null) {
    return NextResponse.json(
      { error: "Чтобы менять свои смены, откройте админку через Telegram" },
      { status: 403 },
    );
  }

  let body: { weekOf?: unknown; selectedDays?: unknown };
  try {
    body = (await request.json()) as { weekOf?: unknown; selectedDays?: unknown };
  } catch {
    return NextResponse.json({ error: "Неверный формат запроса" }, { status: 400 });
  }

  const rawWeekOf =
    typeof body.weekOf === "string" && body.weekOf.trim()
      ? body.weekOf.trim()
      : getMoscowWeekMonday(new Date());
  if (!isValidWeekMonday(rawWeekOf)) {
    return NextResponse.json({ error: "Некорректная неделя" }, { status: 400 });
  }
  const weekOf = resolveScheduleWeekMonday(rawWeekOf);

  if (!Array.isArray(body.selectedDays) || !body.selectedDays.every((item) => typeof item === "number")) {
    return NextResponse.json({ error: "Укажите список выбранных дней" }, { status: 400 });
  }

  try {
    const { schedule, selectedDays } = await updateStaffAvailabilityFromApp(auth.supabase, {
      telegramId: auth.userId,
      weekOf,
      selectedDays: body.selectedDays,
    });

    const token = process.env.TELEGRAM_BOT_TOKEN;
    if (token) {
      const telegramId = auth.userId;
      after(async () => {
        try {
          const bot = createBot(token);
          await syncStaffAvailabilitySummaryPhoto(
            auth.supabase,
            { telegramId, weekOf, selectedDays, schedule },
            (chatId, photo, caption) => bot.api.sendPhoto(chatId, photo, { caption }),
          );
        } catch (error) {
          console.error("Failed to sync staff availability photo after TMA edit", error);
        }
      });
    }

    const payload = await buildScheduleResponse(auth.supabase, weekOf, auth, schedule);
    return NextResponse.json(payload);
  } catch (error) {
    if (error instanceof StaffNotOnRosterError) {
      return NextResponse.json({ error: "Этот аккаунт не участвует в графике смен" }, { status: 403 });
    }
    console.error("Failed to update staff schedule", error);
    return NextResponse.json({ error: "Не удалось сохранить отметки" }, { status: 500 });
  }
}
