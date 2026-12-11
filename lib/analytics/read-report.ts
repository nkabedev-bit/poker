import "server-only";

import { createClient, type SupabaseClient } from "@supabase/supabase-js";
import { readAllPages } from "@/lib/supabase/read-all-pages";
import { getServerEnv } from "@/lib/env";
import { reportBounds, type Filters, type ReportPeriod } from "./filters";
import type { AttendanceEntry, LapsedPlayer } from "./attendance";
import type { RevenueEntry } from "./revenue";
import type { SignupCancellation, SignupEntry, SignupEventSummary } from "./signups";
import type { Draw, Game, MonthlyStock, PlayerGame, Reward, Stock, TaskEvent, TaskGameProgress } from "./report";
import { computeWheelBalances, type WheelPlayerBalance } from "./wheel-balances";

type Bounds = ReturnType<typeof reportBounds>;
type PassActivity = { tasks: TaskEvent[]; rewards: Reward[]; games: Game[] };
type PassReport = PassActivity & { tab: "pass"; progress: TaskGameProgress[] };
type WheelReport = { tab: "wheel"; draws: Draw[]; stock: Stock[]; balances: WheelPlayerBalance[] };
type AttendanceReport = { tab: "attendance"; entries: AttendanceEntry[]; lapsed: LapsedPlayer[] };
type RevenueReport = { tab: "revenue"; entries: RevenueEntry[] };
type SignupsReport = {
  tab: "signups";
  events: SignupEventSummary[];
  entries: SignupEntry[];
  cancellations: SignupCancellation[];
};
export type AnalyticsReport = PassReport | WheelReport | AttendanceReport | RevenueReport | SignupsReport;

function reportClient() {
  const env = getServerEnv();
  return createClient(env.NEXT_PUBLIC_SUPABASE_URL, env.SUPABASE_SERVICE_ROLE_KEY, {
    auth: { autoRefreshToken: false, persistSession: false },
  });
}

async function readPassActivity(supabase: SupabaseClient, bounds: Bounds): Promise<PassActivity> {
  const [tasks, rewards, games] = await Promise.all([
    readAllPages<TaskEvent>((from, to) => supabase
      .rpc("analytics_battle_pass_tasks", { p_from: bounds.from, p_to: bounds.to })
      .order("game_start", { ascending: false }).order("account_id").order("task_id").range(from, to)),
    readAllPages<Reward>((from, to) => supabase.from("battle_pass_rewards")
      .select("account_id, player_name, milestone, created_at, week_start")
      .gte("created_at", bounds.from).lt("created_at", bounds.to)
      .order("created_at", { ascending: false }).order("account_id").order("milestone").order("week_start")
      .range(from, to)),
    readAllPages<Game>((from, to) => supabase
      .rpc("analytics_battle_pass_games", { p_from: bounds.from, p_to: bounds.to })
      .order("game_start", { ascending: false }).range(from, to)),
  ]);
  return { tasks, rewards, games };
}

async function readDraws(supabase: SupabaseClient, bounds: Bounds): Promise<Draw[]> {
  const stored = await readAllPages<Omit<Draw, "player_name"> & {
    player_name: string | null;
    client_bot_users: { display_name: string | null } | null;
  }>((from, to) => supabase.from("lucky_wheel_draws")
    .select("id, account_id, player_name, prize, created_at, client_bot_users(display_name)")
    .gte("created_at", bounds.from).lt("created_at", bounds.to)
    .order("created_at", { ascending: false }).order("id").range(from, to));

  return stored.map(({ client_bot_users, player_name, ...draw }) => ({
    ...draw,
    player_name: player_name?.trim() || client_bot_users?.display_name?.trim() || "Без имени",
  }));
}

async function readWheelBalances(supabase: SupabaseClient): Promise<WheelPlayerBalance[]> {
  const [battlePassRewards, approvedReviews, gameTimeAwards, attendanceAwards, achievements, draws, users] = await Promise.all([
    readAllPages<{ account_id: string }>((from, to) => supabase.from("battle_pass_rewards")
      .select("account_id")
      .eq("milestone", 3)
      .order("account_id").order("week_start").range(from, to)),
    readAllPages<{ account_id: string }>((from, to) => supabase.from("lucky_wheel_reviews")
      .select("account_id")
      .eq("status", "approved")
      .order("id").range(from, to)),
    readAllPages<{ account_id: string }>((from, to) => supabase.from("lucky_wheel_game_time_awards")
      .select("account_id")
      .order("account_id").order("week_start").range(from, to)),
    readAllPages<{ account_id: string; reason: string }>((from, to) => supabase.from("lucky_wheel_attendance_awards")
      .select("account_id, reason")
      .order("account_id").order("played_at").range(from, to)),
    readAllPages<{ account_id: string; starting_count: number; earned_ids: string[] | null }>((from, to) =>
      supabase.from("lucky_wheel_achievements")
        .select("account_id, starting_count, earned_ids")
        .order("account_id").range(from, to)),
    readAllPages<{ account_id: string | null; prize: string; created_at: string }>((from, to) =>
      supabase.from("lucky_wheel_draws")
        .select("account_id, prize, created_at")
        .not("account_id", "is", null)
        .order("created_at", { ascending: false }).order("id").range(from, to)),
    readAllPages<{ id: string; display_name: string | null }>((from, to) => supabase.from("client_bot_users")
      .select("id, display_name")
      .order("id").range(from, to)),
  ]);

  const playerNames = new Map<string, string>();
  for (const user of users) {
    if (user.display_name?.trim()) playerNames.set(user.id, user.display_name.trim());
  }

  return computeWheelBalances({
    battlePassRewards,
    approvedReviews,
    gameTimeAwards,
    attendanceAwards,
    achievements,
    draws,
    playerNames,
  });
}

async function readAttendanceData(supabase: SupabaseClient, bounds: Bounds) {
  const [entries, lapsed] = await Promise.all([
    readAllPages<AttendanceEntry>((from, to) => supabase
      .rpc("analytics_attendance_entries", { p_from: bounds.from, p_to: bounds.to })
      .order("game_start", { ascending: false }).order("player_name").range(from, to)),
    readAllPages<LapsedPlayer>((from, to) => supabase
      .rpc("analytics_attendance_lapsed", { p_as_of: bounds.to, p_min_games: 3, p_inactive_days: 14 })
      .order("total_games", { ascending: false }).order("last_game_start", { ascending: false }).range(from, to)),
  ]);
  return { entries, lapsed };
}

async function readRevenueData(supabase: SupabaseClient, bounds: Bounds) {
  const entries = await readAllPages<RevenueEntry>((from, to) => supabase
    .rpc("analytics_revenue_entries", { p_from: bounds.from, p_to: bounds.to })
    .order("game_start", { ascending: false }).order("player_name").range(from, to));
  return { entries };
}

async function readSignupsData(supabase: SupabaseClient, bounds: Bounds) {
  const [events, entries, cancellations] = await Promise.all([
    readAllPages<SignupEventSummary>((from, to) => supabase
      .rpc("analytics_signup_events", { p_from: bounds.from, p_to: bounds.to })
      .order("game_start", { ascending: false }).range(from, to)),
    readAllPages<SignupEntry>((from, to) => supabase
      .rpc("analytics_signup_entries", { p_from: bounds.from, p_to: bounds.to })
      .order("game_start", { ascending: false }).order("created_at", { ascending: false }).range(from, to)),
    readAllPages<SignupCancellation>((from, to) => supabase
      .rpc("analytics_signup_cancellations", { p_from: bounds.from, p_to: bounds.to })
      .order("cancelled_at", { ascending: false }).range(from, to)),
  ]);
  return { events, entries, cancellations };
}

async function optionalExport<T>(label: string, fallback: T, loader: () => Promise<T>): Promise<T> {
  try {
    return await loader();
  } catch (error) {
    console.warn(`Optional analytics export section (${label}) unavailable`, error);
    return fallback;
  }
}

export async function readReport(filters: Filters): Promise<AnalyticsReport> {
  const supabase = reportClient();
  const bounds = reportBounds(filters);

  if (filters.tab === "pass") {
    const [activity, progress] = await Promise.all([
      readPassActivity(supabase, bounds),
      filters.item ? readAllPages<TaskGameProgress>((from, to) => {
        let query = supabase.rpc("analytics_battle_pass_task_progress", {
          p_from: bounds.from, p_to: bounds.to, p_task: filters.item,
        });
        if (filters.player) query = query.eq("account_id", filters.player);
        if (filters.week) query = query.eq("week_start", filters.week);
        return query.order("game_start").order("account_id").range(from, to);
      }) : Promise.resolve([]),
    ]);
    return { tab: "pass", ...activity, progress };
  }

  if (filters.tab === "attendance") {
    const data = await readAttendanceData(supabase, bounds);
    return { tab: "attendance", ...data };
  }

  if (filters.tab === "revenue") {
    const data = await readRevenueData(supabase, bounds);
    return { tab: "revenue", ...data };
  }

  if (filters.tab === "signups") {
    const data = await readSignupsData(supabase, bounds);
    return { tab: "signups", ...data };
  }

  const [draws, stock, balances] = await Promise.all([
    readDraws(supabase, bounds),
    supabase.rpc("analytics_lucky_wheel_stock", { p_month: `${filters.month}-01` }),
    readWheelBalances(supabase),
  ]);
  if (stock.error) throw stock.error;
  return { tab: "wheel", draws, stock: (stock.data ?? []) as Stock[], balances };
}

export async function readExportActivity(period: ReportPeriod) {
  const supabase = reportClient();
  const bounds = reportBounds(period);
  const [pass, playerGames, draws, monthlyStock, wheelBalances, attendance, revenue, signups] = await Promise.all([
    readPassActivity(supabase, bounds),
    readAllPages<PlayerGame>((from, to) => supabase
      .rpc("analytics_battle_pass_player_games", { p_from: bounds.from, p_to: bounds.to })
      .gte("game_start", bounds.from)
      .order("game_start").order("account_id").range(from, to)),
    readDraws(supabase, bounds),
    readAllPages<MonthlyStock>((from, to) => supabase
      .rpc("analytics_lucky_wheel_stock_range", { p_from: period.from, p_to: period.to })
      .order("month_start").order("prize").range(from, to)),
    optionalExport("wheel_balances", [] as WheelPlayerBalance[], () => readWheelBalances(supabase)),
    optionalExport("attendance", { entries: [] as AttendanceEntry[], lapsed: [] as LapsedPlayer[] }, () => readAttendanceData(supabase, bounds)),
    optionalExport("revenue", { entries: [] as RevenueEntry[] }, () => readRevenueData(supabase, bounds)),
    optionalExport("signups", {
      events: [] as SignupEventSummary[],
      entries: [] as SignupEntry[],
      cancellations: [] as SignupCancellation[],
    }, () => readSignupsData(supabase, bounds)),
  ]);
  return { ...pass, playerGames, draws, monthlyStock, wheelBalances, attendance, revenue, signups };
}
