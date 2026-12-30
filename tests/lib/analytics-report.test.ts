import { describe, expect, it } from "vitest";
import { readFilters, reportBounds, reportHref, timeline } from "@/lib/analytics/filters";
import { gameBreakdown, pageOf, prizePlayers, selectTasks, stockCounts, taskBreakdown, taskProgressReport, taskStatus, type Draw, type TaskEvent, type TaskGameProgress } from "@/lib/analytics/report";

const player = "00000000-0000-4000-8000-000000000001";
const secondPlayer = "00000000-0000-4000-8000-000000000002";
const tournament = "2026-12-10T16:30:00Z";
const tasks: TaskEvent[] = [
  { task_id: "knockouts-3", result_value: 4, account_id: player, player_name: "Туз",
    game_start: tournament, game_title: "Winter Series", week_start: "2026-12-07T09:00:00Z" },
  { task_id: "early", result_value: null, account_id: player, player_name: "Туз",
    game_start: tournament, game_title: "Winter Series", week_start: "2026-12-07T09:00:00Z" },
  { task_id: "early", result_value: null, account_id: secondPlayer, player_name: "Дама",
    game_start: tournament, game_title: "Winter Series", week_start: "2026-12-07T09:00:00Z" },
];

describe("Club analytics filters and totals", () => {
  it("uses calendar days in Moscow for an inclusive report period", () => {
    const filters = readFilters({ from: "2026-12-10", to: "2026-12-11" }, "2026-12-11");
    expect(reportBounds(filters)).toEqual({
      from: "2026-12-10T00:00:00+03:00", to: "2026-12-12T00:00:00+03:00",
    });
    const events = ["2026-12-10T20:59:59Z", "2026-12-10T21:00:00Z"];
    expect(timeline(events, filters, (event) => event).map((bar) => bar.count)).toEqual([1, 1]);
  });

  it("drills down to one player, task and tournament", () => {
    const filters = readFilters({ q: "ТУЗ", player, item: "early", game: tournament, page: "3" }, "2026-12-11");
    expect(selectTasks(tasks, filters)).toMatchObject([{ account_id: player, task_id: "early" }]);
    expect(reportHref(filters, { item: "" })).not.toContain("page=");
    expect(gameBreakdown(tasks)).toMatchObject([{ count: 3, players: 2 }]);
    expect(taskBreakdown(tasks, filters)[0]).toMatchObject({ id: "early", count: 2, players: 2 });
  });

  it("uses the knockout goals in effect during the selected period", () => {
    const goals = (from: string, to: string) => taskBreakdown([], { from, to })
      .filter(({ id }) => id.startsWith("knockouts-")).map(({ label }) => label);
    expect(goals("2026-12-21", "2026-12-27")).toEqual(["3 нокаута", "6 нокаутов", "9 нокаутов"]);
    expect(goals("2026-12-29", "2027-01-03")).toEqual(["2 нокаута", "4 нокаута", "6 нокаутов"]);
    expect(goals("2026-12-28", "2026-12-28")).toHaveLength(5);
    expect(readFilters({ item: "knockouts-4" }, "2027-01-04").item).toBe("knockouts-4");
    expect(readFilters({ item: "knockouts-9" }, "2027-01-04").item).toBe("");
  });

  it("reports the two remaining limits and the available prizes separately", () => {
    const stock = { prize: "pass" as const, monthly_cap: 10, weekly_cap: 3, won: 9, won_this_week: 1, available_now: 1 };
    expect(stockCounts(stock)).toEqual({ remaining: 1, remainingThisWeek: 2, available: 1 });
    expect(stockCounts({ ...stock, won_this_week: null, available_now: null }))
      .toEqual({ remaining: 1, remainingThisWeek: null, available: null });
  });

  it("keeps the journal on the last page if filtering removed subsequent rows", () => {
    expect(pageOf(tasks, 7, 2)).toMatchObject({ page: 2, pages: 2, total: 3, offset: 2, rows: [tasks[2]] });
  });

  it("includes partial progress and counts the same player separately each week", () => {
    const progress: TaskGameProgress[] = [
      { ...tasks[0], metric: "knockouts", target: 3, game_value: 2, games_played: 1, completed: false,
        result_value: 2, game_start: "2026-12-08T16:30:00Z", game_title: "Early game" },
      { ...tasks[0], metric: "knockouts", target: 3, game_value: 2, games_played: 2, completed: true },
      { ...tasks[0], metric: "knockouts", target: 3, game_value: 1, games_played: 1, completed: false,
        result_value: 1, game_start: "2026-12-16T16:30:00Z", week_start: "2026-12-14T09:00:00Z" },
      { ...tasks[0], account_id: secondPlayer, metric: "knockouts", target: 3, game_value: 0, games_played: 1,
        completed: false, result_value: 0 },
    ];
    const filters = readFilters({ from: "2026-12-10", to: "2026-12-16", item: "knockouts-3" }, "2026-12-16");
    const { snapshots } = taskProgressReport(progress, filters);
    expect(snapshots.map(taskStatus)).toEqual(["partial", "done", "none"]);
    expect(snapshots[1].games_played).toBe(2);

    const selected = taskProgressReport(progress, { ...filters, player, game: new Date(tournament).toISOString() });
    expect(selected.snapshots.map(taskStatus)).toEqual(["done"]);
    expect(selected.history.map((row) => row.game_title)).toEqual(["Winter Series", "Early game"]);
  });

  it("counts a selected prize against all of that winner's attempts", () => {
    const draws: Draw[] = [
      { id: "1", prize: "pass", created_at: tournament, account_id: player, player_name: "Туз" },
      { id: "2", prize: "joke", created_at: tournament, account_id: player, player_name: "Туз" },
      { id: "3", prize: "socks", created_at: tournament, account_id: secondPlayer, player_name: "Дама" },
    ];
    expect(prizePlayers(draws, "pass")).toEqual([{ id: player, name: "Туз", count: 1, attempts: 2, last: tournament }]);
  });
});
