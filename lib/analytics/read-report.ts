import "server-only";

import { createClient, type SupabaseClient } from "@supabase/supabase-js";
import { readAllPages } from "@/lib/supabase/read-all-pages";
import { getServerEnv } from "@/lib/env";
import { reportBounds, type Filters, type ReportPeriod, type ReportTab } from "./filters";
import type { ExportActivity } from "./export-data";
import type { AttendanceEntry, LapsedPlayer } from "./attendance";
import type { RevenueEntry } from "./revenue";
import type { SignupCancellation, SignupEntry, SignupEventSummary } from "./signups";
import type { Draw, Game, MonthlyStock, PlayerGame, Reward, Stock, TaskEvent, TaskGameProgress } from "./report";
import { computeWheelBalances, type WheelPlayerBalance } from "./wheel-balances";
import { wheelWeekStart, type WheelSpinGrant } from "./wheel-insights";

type Bounds = ReturnType<typeof reportBounds>;
type PassActivity = { tasks: TaskEvent[]; rewards: Reward[]; games: Game[] };
type PassReport = PassActivity & { tab: "pass"; progress: TaskGameProgress[] };
type WheelReport = {
  tab: "wheel";
  draws: Draw[];
  stock: Stock[];
  balances: WheelPlayerBalance[];
  spinGrants: WheelSpinGrant[];
  priorDraws: Draw[];
};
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

async function readDraws(supabase: SupabaseClient, bounds: Bounds) {
  const stored = await readAllPages<Omit<Draw, "player_name"> & {
    player_name: string | null;
    client_bot_users: { display_name: string | null } | null;
  }>((from, to) => supabase.from("lucky_wheel_draws")
    .select("id, account_id, player_name, prize, created_at, issued_at, client_bot_users(display_name)")
    .gte("created_at", wheelWeekStart(bounds.from)).lt("created_at", bounds.to)
    .order("created_at", { ascending: false }).order("id").range(from, to));

  const all = stored.map(({ client_bot_users, player_name, ...draw }) => ({
    ...draw,
    player_name: player_name?.trim() || client_bot_users?.display_name?.trim() || "Без имени",
  }));
  // Earlier draws affect the first weekly quota but never enter the period ledger.
  const start = Date.parse(bounds.from);
  const split = all.findIndex(row => Date.parse(row.created_at) < start);
  return split < 0 ? { draws: all, priorDraws: [] } : { draws: all.slice(0, split), priorDraws: all.slice(split) };
}

function inBounds(timestamp: string | null | undefined, fromMs: number, toMs: number): timestamp is string {
  if (!timestamp) return false;
  const ms = Date.parse(timestamp);
  return Number.isFinite(ms) && ms >= fromMs && ms < toMs;
}

async function readWheelBalancesAndGrants(
  supabase: SupabaseClient,
  bounds: Bounds,
): Promise<{ balances: WheelPlayerBalance[]; spinGrants: WheelSpinGrant[] }> {
  const [battlePassRewards, approvedReviews, gameTimeAwards, attendanceAwards, achievements, draws, users] = await Promise.all([
    readAllPages<{ account_id: string; created_at: string }>((from, to) => supabase.from("battle_pass_rewards")
      .select("account_id, created_at")
      .eq("milestone", 3)
      .order("account_id").order("week_start").range(from, to)),
    readAllPages<{ account_id: string; decided_at: string | null; created_at: string }>((from, to) => supabase.from("lucky_wheel_reviews")
      .select("account_id, decided_at, created_at")
      .eq("status", "approved")
      .order("id").range(from, to)),
    readAllPages<{ account_id: string; week_start: string }>((from, to) => supabase.from("lucky_wheel_game_time_awards")
      .select("account_id, week_start")
      .order("account_id").order("week_start").range(from, to)),
    readAllPages<{ account_id: string; reason: string; played_at: string }>((from, to) => supabase.from("lucky_wheel_attendance_awards")
      .select("account_id, reason, played_at")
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

  const nameOf = (accountId: string) => playerNames.get(accountId)?.trim() || "Без имени";
  const fromMs = Date.parse(bounds.from);
  const toMs = Date.parse(bounds.to);
  const spinGrants: WheelSpinGrant[] = [];

  for (const row of battlePassRewards) {
    if (inBounds(row.created_at, fromMs, toMs)) {
      spinGrants.push({
        account_id: row.account_id,
        player_name: nameOf(row.account_id),
        source: "battle_pass",
        granted_at: row.created_at,
      });
    }
  }
  for (const row of approvedReviews) {
    const at = row.decided_at ?? row.created_at;
    if (inBounds(at, fromMs, toMs)) {
      spinGrants.push({
        account_id: row.account_id,
        player_name: nameOf(row.account_id),
        source: "review",
        granted_at: at,
      });
    }
  }
  for (const row of gameTimeAwards) {
    if (inBounds(row.week_start, fromMs, toMs)) {
      spinGrants.push({
        account_id: row.account_id,
        player_name: nameOf(row.account_id),
        source: "game_time",
        granted_at: row.week_start,
      });
    }
  }
  for (const row of attendanceAwards) {
    if (inBounds(row.played_at, fromMs, toMs)) {
      spinGrants.push({
        account_id: row.account_id,
        player_name: nameOf(row.account_id),
        source: row.reason === "referral" ? "referral" : "return",
        granted_at: row.played_at,
      });
    }
  }
  spinGrants.sort((a, b) => Date.parse(b.granted_at) - Date.parse(a.granted_at) || a.account_id.localeCompare(b.account_id));

  const balances = computeWheelBalances({
    battlePassRewards,
    approvedReviews,
    gameTimeAwards,
    attendanceAwards,
    achievements,
    draws,
    playerNames,
  });

  return { balances, spinGrants };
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

  const [periodDraws, stock, wheelData] = await Promise.all([
    readDraws(supabase, bounds),
    supabase.rpc("analytics_lucky_wheel_stock", { p_month: `${filters.month}-01` }),
    readWheelBalancesAndGrants(supabase, bounds),
  ]);
  if (stock.error) throw stock.error;
  return {
    tab: "wheel",
    ...periodDraws,
    stock: (stock.data ?? []) as Stock[],
    balances: wheelData.balances,
    spinGrants: wheelData.spinGrants,
  };
}

export async function readExportActivity(tab: ReportTab, period: ReportPeriod): Promise<ExportActivity> {
  const supabase = reportClient();
  const bounds = reportBounds(period);
  if (tab === "attendance") return { tab, ...await readAttendanceData(supabase, bounds) };
  if (tab === "revenue") return { tab, ...await readRevenueData(supabase, bounds) };
  if (tab === "signups") return { tab, ...await readSignupsData(supabase, bounds) };

  if (tab === "pass") {
    const [pass, playerGames] = await Promise.all([
      readPassActivity(supabase, bounds),
      readAllPages<PlayerGame>((from, to) => supabase
        .rpc("analytics_battle_pass_player_games", { p_from: bounds.from, p_to: bounds.to })
        .gte("game_start", bounds.from)
        .order("game_start").order("account_id").range(from, to)),
    ]);
    return { tab, ...pass, playerGames };
  }

  const [periodDraws, monthlyStock, wheel, attendance] = await Promise.all([
    readDraws(supabase, bounds),
    readAllPages<MonthlyStock>((from, to) => supabase
      .rpc("analytics_lucky_wheel_stock_range", { p_from: period.from, p_to: period.to })
      .order("month_start").order("prize").range(from, to)),
    readWheelBalancesAndGrants(supabase, bounds),
    // Only the account sets are needed to segment spin balances.
    readAttendanceData(supabase, bounds),
  ]);
  return {
    tab, ...periodDraws, monthlyStock, wheelBalances: wheel.balances, wheelSpinGrants: wheel.spinGrants,
    activeAccountIds: new Set(attendance.entries.flatMap(({ account_id }) => account_id ? [account_id] : [])),
    lapsedAccountIds: new Set(attendance.lapsed.flatMap(({ account_id }) => account_id ? [account_id] : [])),
  };
}
