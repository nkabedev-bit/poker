import { prizeLabels, reportTimeZone, taskLabelsForPeriod, type ReportPeriod } from "./filters";
import {
  attendanceBreakdown, attendanceGameBreakdown, attendanceSegment, newcomerConversion,
  type AttendanceEntry, type LapsedPlayer,
} from "./attendance";
import {
  revenueArticleBreakdown, revenueCategory, revenueCategoryBreakdown, revenueGameBreakdown, revenueSummary,
  type RevenueEntry,
} from "./revenue";
import {
  isLateCancellation, signupStatusBreakdown, signupsSummary,
  type SignupCancellation, type SignupEntry, type SignupEventSummary,
} from "./signups";
import {
  countPlayers, isWin, prizeBreakdown, stockCounts, taskBreakdown,
  type Draw, type Game, type MonthlyStock, type PlayerGame, type Reward, type TaskEvent,
} from "./report";
import { spinSourceBreakdown, spinSourceLabels, wheelBalancesSummary, type WheelPlayerBalance } from "./wheel-balances";
import {
  computeWeeklyCapExhaustion,
  computeWheelBalanceSegments,
  isMaterialPrize,
  prizeCategory,
  spinGrantBreakdown,
  wheelFulfillmentSummary,
  wheelTargetProbabilities,
  type WheelSpinGrant,
} from "./wheel-insights";

export type ExportActivity =
  | { tab: "pass"; tasks: TaskEvent[]; rewards: Reward[]; games: Game[]; playerGames: PlayerGame[] }
  | { tab: "wheel"; draws: Draw[]; priorDraws?: Draw[]; monthlyStock: MonthlyStock[]; wheelBalances: WheelPlayerBalance[];
      wheelSpinGrants: WheelSpinGrant[]; activeAccountIds: Set<string>; lapsedAccountIds: Set<string> }
  | { tab: "attendance"; entries: AttendanceEntry[]; lapsed: LapsedPlayer[] }
  | { tab: "revenue"; entries: RevenueEntry[] }
  | { tab: "signups"; events: SignupEventSummary[]; entries: SignupEntry[]; cancellations: SignupCancellation[] };

const rewardRules = {
  3: { reward: "Спин Колеса удачи", amount: 1 },
  6: { reward: "Очки основного рейтинга Series", amount: 15 },
  9: { reward: "Проходки на турниры", amount: 2 },
} as const;

export function buildAnalyticsExport(period: ReportPeriod, activity: ExportActivity, exportedAt: string) {
  const players = new Map<string, { player_ref: string; nickname: string }>();

  function playerRef(id: string | null, nickname: string) {
    if (!id) return null;
    const known = players.get(id);
    if (known) return known.player_ref;
    const player_ref = `p${players.size + 1}`;
    players.set(id, { player_ref, nickname });
    return player_ref;
  }

  function metadata(notes: Record<string, string>) {
    return {
      schema_version: 2,
      club: "Majestic",
      tab: activity.tab,
      period: { from: period.from, to: period.to, inclusive: true, timezone: reportTimeZone },
      exported_at: exportedAt,
      notes: {
        scope: "Выгрузка включает текущую вкладку за выбранный период без дополнительных фильтров экрана.",
        joins: "player_ref связывает строки с клубными никами в players и действует внутри этого файла.",
        ...notes,
      },
      players: [...players.values()],
    };
  }

  if (activity.tab === "pass") {
    const { tasks, rewards, games, playerGames } = activity;
    // Process tournament rows first so the player's current club nickname wins
    // over older aliases stored in the rewards log.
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
    return {
      ...metadata({
        battle_pass: "Неделя Боевого пропуска начинается в понедельник в 12:00 МСК. Каждый порог засчитывается один раз за неделю. История по турнирам содержит накопленный прогресс, включая вклад более ранних игр той же недели. Журнал зачётов привязан к началу турнира, журнал наград — к моменту выдачи.",
      }),
      battle_pass: {
        summary: {
          tournaments: games.length,
          players_with_progress: countPlayers(playerGames),
          players_with_completions: countPlayers(tasks),
          completed_tasks: tasks.length,
          awarded_milestones: rewards.length,
        },
        task_labels: taskLabelsForPeriod(period),
        reward_rules: rewardRules,
        completions_by_task: taskBreakdown(tasks, period).map(({ id, count, players }) => ({ task: id, count, players })),
        tournaments: games.map(({ game_start, game_title, players }) => ({ game_start, game_title, players })),
        progress_by_tournament: progression,
        completed_tasks: completions,
        rewards: issued,
      },
    };
  }

  if (activity.tab === "wheel") {
    const { draws, monthlyStock, wheelBalances, wheelSpinGrants, activeAccountIds, lapsedAccountIds } = activity;
    const balanceSummary = wheelBalancesSummary(wheelBalances);
    const balanceSegments = computeWheelBalanceSegments(wheelBalances, { activeAccountIds, lapsedAccountIds });
    const balanceLog = wheelBalances.map((row) => ({
      player_ref: playerRef(row.account_id, row.player_name),
      nickname: row.player_name,
      balance: row.balance,
      earned: row.earned,
      spent: row.spent,
      battle_pass_spins: row.battle_pass_spins,
      review_spins: row.review_spins,
      game_time_spins: row.game_time_spins,
      referral_spins: row.referral_spins,
      return_spins: row.return_spins,
      achievement_spins: row.achievement_spins,
      locked_achievement_spins: row.locked_achievement_spins,
      last_draw_at: row.last_draw_at,
      attended_in_period: activeAccountIds.has(row.account_id),
      is_lapsed_regular: lapsedAccountIds.has(row.account_id),
      never_spun: row.spent === 0,
    }));
    const drawLog = draws.map((row) => ({
      player_ref: playerRef(row.account_id, row.player_name),
      nickname_at_draw: row.player_name,
      drawn_at: row.created_at,
      outcome: row.prize,
      category: prizeCategory(row.prize),
      issued_at: row.issued_at ?? null,
    }));
    const spinGrantLog = wheelSpinGrants.map((row) => ({
      player_ref: playerRef(row.account_id, row.player_name),
      source: row.source,
      granted_at: row.granted_at,
    }));
    const wins = draws.filter(isWin);
    const repeatDrawsCount = draws.filter((row) => row.prize === "repeat").length;
    const spentSpinsCount = draws.length - repeatDrawsCount;
    const materialWinsCount = draws.filter((row) => isMaterialPrize(row.prize)).length;
    const nonMaterialWinsCount = wins.length - materialWinsCount;
    const fulfillment = wheelFulfillmentSummary(draws);
    const weeklyCapExhaustion = computeWeeklyCapExhaustion(draws, monthlyStock, activity.priorDraws);
    return {
      ...metadata({
        wheel: "draws, spin_grants и weekly_cap_exhaustion относятся к выбранному периоду; player_balances и spins_by_source — накопительные снимки на момент выгрузки (locked_achievement_spins — стартовые спины за достижения, открывающиеся по 3 каждую неделю с понедельника 12:00 МСК). В draws один результат на прокрут, включая повторные попытки (spent_spins = draws - repeat_draws). Призовые (prize_wins) разделены на материальные с лимитом (material_prize_wins: проходка, скидка, мерч, колода) и нематериальные бонусы (non_material_wins: трек, лудоплашка). Выдача физ. призов отражена в issued_at и fulfillment. В spin_grants нет достижений. Для игрового времени указано начало зачётной недели. Номер прокрута отсчитывается с начала недели. draws_with_depleted_caps учитывает прокруты после исчерпания как минимум пяти из шести недельных лимитов.",
        inventory: "Запас призов показан за полные календарные месяцы, которые пересекают выбранный период. Остатки рассчитаны на момент выгрузки. Недельные лимиты обновляются в понедельник в 12:00 МСК. Доступное к розыгрышу количество указывается для текущего месяца.",
      }),
      lucky_wheel: {
        summary: {
          draws: draws.length,
          spent_spins: spentSpinsCount,
          repeat_draws: repeatDrawsCount,
          players: countPlayers(draws),
          prize_wins: wins.length,
          material_prize_wins: materialWinsCount,
          non_material_wins: nonMaterialWinsCount,
          issued_merch_prizes: fulfillment.merch_issued,
          pending_merch_prizes: fulfillment.merch_pending,
          current_spins_balance: balanceSummary.totalBalance,
          players_with_spins_balance: balanceSummary.playersWithBalance,
          current_spins_earned_all_time: balanceSummary.totalEarned,
          current_spins_spent_all_time: balanceSummary.totalSpent,
        },
        outcome_labels: prizeLabels,
        spin_source_labels: spinSourceLabels,
        spins_by_source: spinSourceBreakdown(wheelBalances).map(({ id, count, players }) => ({ source: id, count, players })),
        spins_earned_in_period_by_source: spinGrantBreakdown(wheelSpinGrants).map(({ id, count, players }) => ({
          source: id, count, players,
        })),
        draws_by_outcome: prizeBreakdown(draws).map(({ id, count, players }) => ({
          outcome: id,
          category: prizeCategory(id),
          count,
          players,
          share_of_draws: draws.length > 0 ? Number((count / draws.length).toFixed(4)) : 0,
          share_of_spent_spins: spentSpinsCount > 0 ? Number((count / spentSpinsCount).toFixed(4)) : 0,
          target_probability: wheelTargetProbabilities[id],
        })),
        fulfillment,
        weekly_cap_exhaustion: weeklyCapExhaustion,
        balance_segments: balanceSegments,
        draws: drawLog,
        spin_grants: spinGrantLog,
        player_balances: balanceLog,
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

  if (activity.tab === "attendance") {
    const { entries: attendanceEntries, lapsed: attendanceLapsed } = activity;
    const attendanceLog = attendanceEntries.map((row) => ({
      player_ref: playerRef(row.account_id, row.player_name),
      nickname: row.player_name,
      game_start: row.game_start,
      game_title: row.game_title,
      segment: attendanceSegment(row),
      career_game_number: row.career_game_number,
      place: row.place,
      knockouts: row.knockouts,
      rebuys: row.rebuys,
      early_seating: row.early,
      returned_next_game_at: row.next_game_start,
    }));
    const lapsedLog = attendanceLapsed.map((row) => ({
      player_ref: playerRef(row.account_id, row.player_name),
      total_games: row.total_games,
      last_game_start: row.last_game_start,
      days_since_last: row.days_since_last,
    }));
    const conversion = newcomerConversion(attendanceEntries);
    return {
      ...metadata({
        attendance: "Сегмент игрока определяется номером его карьерной игры на момент турнира (1 — новичок, 2–5 — вернувшийся, 6+ — регуляр). Остывшие регуляры — от 3 игр в клубе без визитов 14+ дней на конец периода.",
      }),
      attendance: {
        summary: {
          entries: attendanceEntries.length,
          unique_players: countPlayers(attendanceEntries),
          tournaments: attendanceGameBreakdown(attendanceEntries).length,
          newcomers: conversion.totalNewcomers,
          newcomers_returned: conversion.returned,
          newcomers_returned_30d: conversion.returnedWithin30d,
        },
        by_segment: attendanceBreakdown(attendanceEntries).map(({ id, count, players }) => ({ segment: id, count, players })),
        tournaments: attendanceGameBreakdown(attendanceEntries),
        lapsed_regulars: lapsedLog,
        entries: attendanceLog,
      },
    };
  }

  if (activity.tab === "revenue") {
    const { entries: revenueEntries } = activity;
    const revSummary = revenueSummary(revenueEntries);
    const revenueLog = revenueEntries.map((row) => ({
      player_ref: playerRef(row.account_id, row.player_name),
      nickname: row.player_name,
      game_start: row.game_start,
      game_title: row.game_title,
      category: revenueCategory(row),
      ticket_type: row.ticket_type,
      free_entry: row.free_entry,
      free_reason: row.free_reason,
      tier: row.tier,
      ticket_sum: row.ticket_sum,
      reentries_count: row.reentries_count,
      reentries_sum: row.reentries_sum,
      double_reentries_count: row.double_reentries_count,
      double_reentries_sum: row.double_reentries_sum,
      addons_count: row.addons_count,
      addons_sum: row.addons_sum,
      total_sum: row.total_sum,
      paid: row.paid,
      payment_method: row.payment_method,
      paid_at: row.paid_at,
    }));
    return {
      ...metadata({
        revenue: "Снимки кассы сохраняются при финише турнира и обновляются при доплатах в settling.",
      }),
      revenue: {
        summary: revSummary,
        by_category: revenueCategoryBreakdown(revenueEntries).map(({ id, count, sum, players }) => ({
          category: id, count, sum, players,
        })),
        by_article: revenueArticleBreakdown(revenueEntries),
        tournaments: revenueGameBreakdown(revenueEntries),
        entries: revenueLog,
      },
    };
  }

  const { events: signupEvents, entries: signupEntries, cancellations: signupCancellations } = activity;
  const signupsSum = signupsSummary(signupEvents, signupEntries, signupCancellations);
  const signupLog = signupEntries.map((row) => ({
    player_ref: playerRef(row.account_id, row.player_name),
    nickname: row.player_name,
    game_start: row.game_start,
    game_title: row.game_title,
    status: row.status,
    ticket_type: row.ticket_type,
    use_pass: row.use_pass,
    created_at: row.created_at,
  }));
  const cancellationLog = signupCancellations.map((row) => ({
    player_ref: playerRef(row.account_id, row.player_name),
    nickname: row.player_name,
    game_start: row.game_start,
    game_title: row.game_title,
    cancelled_at: row.cancelled_at,
    hours_before_start: row.hours_before_start,
    late: isLateCancellation(row),
  }));
  return {
    ...metadata({
      signups: "Поздней считается отмена за 3 часа и меньше до старта турнира.",
    }),
    signups: {
      summary: signupsSum,
      by_status: signupStatusBreakdown(signupEntries).map(({ id, count, players }) => ({ status: id, count, players })),
      events: signupEvents.map((event) => ({
        game_start: event.game_start,
        game_title: event.game_title,
        max_players: event.max_players,
        buy_in: event.buy_in,
        signed_up: event.signed_up,
        seated: event.seated,
        no_show: event.no_show,
        cancelled: event.cancelled,
        waitlist: event.waitlist,
        reserved: event.reserved,
        duo_count: event.duo_count,
        pass_count: event.pass_count,
      })),
      entries: signupLog,
      cancellations: cancellationLog,
    },
  };
}
