import { prizeLabels, reportTimeZone, taskLabels, type ReportPeriod } from "./filters";
import {
  countPlayers, isWin, prizeBreakdown, stockCounts, taskBreakdown,
  type Draw, type Game, type MonthlyStock, type PlayerGame, type Reward, type TaskEvent,
} from "./report";

type ExportActivity = {
  tasks: TaskEvent[];
  rewards: Reward[];
  games: Game[];
  playerGames: PlayerGame[];
  draws: Draw[];
  monthlyStock: MonthlyStock[];
};

const rewardRules = {
  3: { reward: "Спин Колеса удачи", amount: 1 },
  6: { reward: "Очки основного рейтинга Series", amount: 15 },
  9: { reward: "Проходки на турниры", amount: 2 },
} as const;

export function buildAnalyticsExport(period: ReportPeriod, activity: ExportActivity, exportedAt: string) {
  const { tasks, rewards, games, playerGames, draws, monthlyStock } = activity;
  const players = new Map<string, { player_ref: string; nickname: string }>();

  function playerRef(id: string | null, nickname: string) {
    if (!id) return null;
    const known = players.get(id);
    if (known) return known.player_ref;
    const player_ref = `p${players.size + 1}`;
    players.set(id, { player_ref, nickname });
    return player_ref;
  }

  // Process tournament rows first so the player's current club nickname wins
  // over older aliases stored in the rewards and draw logs.
  const progression = playerGames.map((row) => ({
    player_ref: playerRef(row.account_id, row.player_name),
    game_start: row.game_start,
    week_start: row.week_start,
    knockouts_in_game: row.game_knockouts,
    knockouts_this_week: row.week_knockouts,
    tournaments_this_week: row.games_played,
    place_in_game: row.game_place,
    best_place_this_week: row.week_place,
    seated_before_start: row.game_early,
    seated_early_this_week: row.week_early,
  }));
  const completions = tasks.map((row) => ({
    player_ref: playerRef(row.account_id, row.player_name),
    game_start: row.game_start,
    week_start: row.week_start,
    task: row.task_id,
    result_at_completion: row.result_value,
  }));
  const issued = rewards.map((row) => ({
    player_ref: playerRef(row.account_id, row.player_name),
    issued_at: row.created_at,
    week_start: row.week_start,
    completed_task_threshold: row.milestone,
  }));
  const drawLog = draws.map((row) => ({
    player_ref: playerRef(row.account_id, row.player_name),
    nickname_at_draw: row.player_name,
    drawn_at: row.created_at,
    outcome: row.prize,
  }));
  const wins = draws.filter(isWin);

  return {
    schema_version: 1,
    club: "Majestic",
    period: { from: period.from, to: period.to, inclusive: true, timezone: reportTimeZone },
    exported_at: exportedAt,
    notes: {
      scope: "Выгрузка включает обе вкладки за выбранный период. Фильтры по игроку, заданию, турниру и призу относятся к экрану отчёта.",
      battle_pass: "Неделя Боевого пропуска начинается в понедельник в 12:00 МСК. Каждый порог засчитывается один раз за неделю. История по турнирам содержит накопленный прогресс, включая вклад более ранних игр той же недели. Журнал зачётов привязан к началу турнира, журнал наград — к моменту выдачи.",
      joins: "player_ref связывает строки с клубными никами в players и действует внутри этого файла. game_start связывает прогресс и зачёты с турнирами.",
      wheel: "В журнале один результат на прокрут, включая повторные попытки. Призовыми считаются результаты кроме повторного спина и покерного предсказания.",
      inventory: "Запас охватывает полные календарные месяцы выбранного периода. Для текущего месяца указаны выигрыши за текущую неделю и количество призов, которое можно разыграть с учётом обоих лимитов. Неделя начинается в понедельник в 12:00 МСК.",
    },
    players: [...players.values()],
    battle_pass: {
      summary: {
        tournaments: games.length,
        players_with_progress: countPlayers(playerGames),
        players_with_completions: countPlayers(tasks),
        completed_tasks: tasks.length,
        awarded_milestones: rewards.length,
      },
      task_labels: taskLabels,
      reward_rules: rewardRules,
      completions_by_task: taskBreakdown(tasks).map(({ id, count, players }) => ({ task: id, count, players })),
      tournaments: games.map(({ game_start, game_title, players }) => ({ game_start, game_title, players })),
      progress_by_tournament: progression,
      completed_tasks: completions,
      rewards: issued,
    },
    lucky_wheel: {
      summary: { draws: draws.length, players: countPlayers(draws), prize_wins: wins.length },
      outcome_labels: prizeLabels,
      draws_by_outcome: prizeBreakdown(draws).map(({ id, count, players }) => ({ outcome: id, count, players })),
      draws: drawLog,
      monthly_inventory: monthlyStock.map((row) => {
        const { remaining, remainingThisWeek, available } = stockCounts(row);
        return {
          month: row.month_start.slice(0, 7),
          prize: row.prize,
          monthly_cap: row.monthly_cap,
          won_this_month: row.won,
          remaining_this_month: remaining,
          weekly_cap: row.weekly_cap,
          won_this_week: row.won_this_week,
          remaining_this_week: remainingThisWeek,
          available_now: available,
        };
      }),
    },
  };
}
