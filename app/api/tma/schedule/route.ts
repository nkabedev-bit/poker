import { after, NextResponse } from "next/server";
import type { SupabaseClient } from "@supabase/supabase-js";
import {
  getMoscowWeekMonday,
  isValidWeekMonday,
  loadStaffSchedule,
  STAFF_IDS,
  syncStaffAvailabilitySummaryPhoto,
  updateStaffAvailabilityFromApp,
} from "@/lib/admin-bot/staff-availability";
import { moscowLocalToUtcISO, utcISOToMoscowLocal } from "@/lib/client-bot/schedule-time";
import { createBot } from "@/lib/telegram/bot-client";
import { requireTmaAuth } from "@/lib/tma/require-auth";
import { readRole, type TmaRole } from "@/lib/tma/roles";

export const dynamic = "force-dynamic";

function addDaysToIsoDate(isoDate: string, offset: number): string {
  const date = new Date(`${isoDate}T00:00:00Z`);
  date.setUTCDate(date.getUTCDate() + offset);
  return date.toISOString().slice(0, 10);
}

async function loadStaffRoles(supabase: SupabaseClient): Promise<Map<number, TmaRole>> {
  const { data } = await supabase
    .from("tma_admins")
    .select("telegram_id, role")
    .in("telegram_id", STAFF_IDS);

  const roles = new Map<number, TmaRole>();
  for (const row of data ?? []) {
    const id = Number(row.telegram_id);
    roles.set(id, readRole(id, row.role));
  }
  return roles;
}

async function loadWeekEventTitles(
  supabase: SupabaseClient,
  weekOf: string,
): Promise<Map<string, string[]>> {
  const wednesday = addDaysToIsoDate(weekOf, 2);
  const nextMonday = addDaysToIsoDate(weekOf, 7);
  const startIso = moscowLocalToUtcISO(`${wednesday}T00:00`);
  const endIso = moscowLocalToUtcISO(`${nextMonday}T00:00`);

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
  weekOf: string,
  viewer: { userId: number | null; role: TmaRole },
  preloaded?: Awaited<ReturnType<typeof loadStaffSchedule>>,
) {
  const [schedule, roles, eventTitles] = await Promise.all([
    preloaded ? Promise.resolve(preloaded) : loadStaffSchedule(supabase, weekOf),
    loadStaffRoles(supabase),
    loadWeekEventTitles(supabase, weekOf).catch(() => new Map<string, string[]>()),
  ]);

  const currentWeekOf = getMoscowWeekMonday(new Date());

  return {
    weekOf: schedule.weekOf,
    currentWeekOf,
    datesRange: schedule.datesRange,
    days: schedule.days.map((day, index) => {
      const isoDate = addDaysToIsoDate(schedule.weekOf, index + 2);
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
      canEdit: viewer.userId !== null && STAFF_IDS.includes(viewer.userId),
    },
  };
}

export async function GET(request: Request) {
  const auth = await requireTmaAuth(request);
  if (auth.error) return auth.error;

  const url = new URL(request.url);
  const requestedWeek = url.searchParams.get("weekOf");
  const weekOf = requestedWeek ?? getMoscowWeekMonday(new Date());
  if (!isValidWeekMonday(weekOf)) {
    return NextResponse.json({ error: "Некорректная неделя" }, { status: 400 });
  }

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

  if (!STAFF_IDS.includes(auth.userId)) {
    return NextResponse.json(
      { error: "Вас нет в списке стаффа для графика смен" },
      { status: 403 },
    );
  }

  let body: { weekOf?: unknown; selectedDays?: unknown };
  try {
    body = (await request.json()) as { weekOf?: unknown; selectedDays?: unknown };
  } catch {
    return NextResponse.json({ error: "Неверный формат запроса" }, { status: 400 });
  }

  const weekOf =
    typeof body.weekOf === "string" && body.weekOf.trim()
      ? body.weekOf.trim()
      : getMoscowWeekMonday(new Date());
  if (!isValidWeekMonday(weekOf)) {
    return NextResponse.json({ error: "Некорректная неделя" }, { status: 400 });
  }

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
    console.error("Failed to update staff schedule", error);
    return NextResponse.json({ error: "Не удалось сохранить отметки" }, { status: 500 });
  }
}
