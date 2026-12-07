import "server-only";

import { createClient, type SupabaseClient } from "@supabase/supabase-js";
import { readAllPages } from "@/lib/supabase/read-all-pages";
import { getServerEnv } from "@/lib/env";
import { reportBounds, type Filters, type ReportPeriod } from "./filters";
import type { Draw, Game, MonthlyStock, PlayerGame, Reward, Stock, TaskEvent, TaskGameProgress } from "./report";

type Bounds = ReturnType<typeof reportBounds>;
type PassActivity = { tasks: TaskEvent[]; rewards: Reward[]; games: Game[] };
type PassReport = PassActivity & { tab: "pass"; progress: TaskGameProgress[] };
type WheelReport = { tab: "wheel"; draws: Draw[]; stock: Stock[] };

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

export async function readReport(filters: Filters): Promise<PassReport | WheelReport> {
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

  const [draws, stock] = await Promise.all([
    readDraws(supabase, bounds),
    supabase.rpc("analytics_lucky_wheel_stock", { p_month: `${filters.month}-01` }),
  ]);
  if (stock.error) throw stock.error;
  return { tab: "wheel", draws, stock: (stock.data ?? []) as Stock[] };
}

export async function readExportActivity(period: ReportPeriod) {
  const supabase = reportClient();
  const bounds = reportBounds(period);
  const [pass, playerGames, draws, monthlyStock] = await Promise.all([
    readPassActivity(supabase, bounds),
    readAllPages<PlayerGame>((from, to) => supabase
      .rpc("analytics_battle_pass_player_games", { p_from: bounds.from, p_to: bounds.to })
      .gte("game_start", bounds.from)
      .order("game_start").order("account_id").range(from, to)),
    readDraws(supabase, bounds),
    readAllPages<MonthlyStock>((from, to) => supabase
      .rpc("analytics_lucky_wheel_stock_range", { p_from: period.from, p_to: period.to })
      .order("month_start").order("prize").range(from, to)),
  ]);
  return { ...pass, playerGames, draws, monthlyStock };
}
