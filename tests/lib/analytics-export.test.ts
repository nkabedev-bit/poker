import { beforeEach, describe, expect, it, vi } from "vitest";
import type { ExportActivity } from "@/lib/analytics/export-data";
import { exportHref, readExportPeriod } from "@/lib/analytics/filters";

const mocks = vi.hoisted(() => ({ session: vi.fn(), activity: vi.fn() }));
vi.mock("@/lib/admin-session", () => ({ readAdminSession: mocks.session }));
vi.mock("@/lib/analytics/read-report", () => ({ readExportActivity: mocks.activity }));
const { GET } = await import("@/app/analytics/export/route");

const period = { from: "2026-12-08", to: "2026-12-12" };
const account_id = "00000000-0000-4000-8000-000000000001";
const row = { account_id, player_name: "Туз", game_start: "2026-12-08T19:00:00+03:00", week_start: "2026-12-07T12:00:00+03:00" };
const pass: ExportActivity = {
  tab: "pass",
  games: [{ game_start: row.game_start, game_title: "Winter Series", players: 40 }],
  tasks: [{ ...row, game_title: "Winter Series", task_id: "knockouts-3", result_value: 4 }],
  rewards: [{ ...row, milestone: 3, created_at: "2026-12-08T23:59:59+03:00" }],
  playerGames: [{ ...row, game_title: "Winter Series", game_knockouts: 2, week_knockouts: 4, games_played: 2,
    game_place: 12, week_place: 9, game_early: false, week_early: true }],
};
const wheel: ExportActivity = {
  tab: "wheel",
  wheelBalances: [],
  wheelSpinGrants: [], activeAccountIds: new Set(), lapsedAccountIds: new Set(),
  draws: [
    { ...row, id: "private-draw-id", player_name: "Старый ник", prize: "pass", created_at: row.game_start },
    { id: "another-private-id", account_id: null, player_name: "Гость", prize: "joke", created_at: row.game_start },
  ],
  monthlyStock: [{ month_start: "2026-12-01", prize: "pass", won: 4, monthly_cap: 10, weekly_cap: 3, won_this_week: 1, available_now: 2 }],
};

describe("Analytics export", () => {
  beforeEach(() => {
    vi.resetAllMocks();
    mocks.session.mockResolvedValue("admin");
  });

  const cases: [ExportActivity, string, string[]][] = [
    [pass, "battle_pass", ["battle_pass"]],
    [wheel, "lucky_wheel", ["wheel", "inventory"]],
    [{ tab: "attendance", entries: [], lapsed: [] }, "attendance", ["attendance"]],
    [{ tab: "revenue", entries: [] }, "revenue", ["revenue"]],
    [{ tab: "signups", events: [], entries: [], cancellations: [] }, "signups", ["signups"]],
  ];

  it.each(cases)("downloads only the $0.tab report", async (activity, section, notes) => {
    const { tab } = activity;
    mocks.activity.mockResolvedValue(activity);
    const url = new URL(exportHref({ ...period, tab }), "http://localhost");
    expect(Object.fromEntries(url.searchParams)).toEqual({ tab, ...period });
    const response = await GET(new Request(url));
    expect(response.status).toBe(200);
    expect(response.headers.get("Cache-Control")).toBe("private, no-store");
    expect(response.headers.get("Content-Disposition")).toBe(
      `attachment; filename="majestic-analytics-${tab}-2026-12-08--2026-12-12.json"`,
    );
    expect(mocks.activity).toHaveBeenCalledExactlyOnceWith(tab, period);
    const body = await response.text();
    expect(body).not.toContain(account_id);
    expect(body).not.toContain("private-draw-id");
    const data = JSON.parse(body);
    expect(data.tab).toBe(tab);
    expect(data.period).toEqual({ ...period, inclusive: true, timezone: "Europe/Moscow" });
    expect(Object.keys(data).sort()).toEqual(
      ["schema_version", "club", "tab", "period", "exported_at", "notes", "players", section].sort(),
    );
    expect(Object.keys(data.notes).sort()).toEqual(["scope", "joins", ...notes].sort());
    expect(data[section].summary).toBeDefined();
    if (activity.tab !== "pass" && activity.tab !== "wheel") expect(data.players).toEqual([]);
  });

  it("keeps the battle pass history and its player references", async () => {
    mocks.activity.mockResolvedValue(pass);
    const url = new URL(exportHref({ ...period, tab: "pass" }), "http://localhost");
    const data = await (await GET(new Request(url))).json();
    expect(data.players).toEqual([{ player_ref: "p1", nickname: "Туз" }]);
    expect(data.battle_pass.progress_by_tournament[0]).toMatchObject({
      player_ref: "p1", knockouts_in_game: 2, knockouts_this_week: 4, best_place_this_week: 9,
    });
    expect(data.battle_pass.completed_tasks[0]).toMatchObject({ player_ref: "p1", task: "knockouts-3" });
    expect(data.battle_pass.rewards[0]).toMatchObject({ week_start: row.week_start, completed_task_threshold: 3 });
  });

  it("keeps the wheel logs, guests and stock without importing battle pass players", async () => {
    mocks.activity.mockResolvedValue(wheel);
    const url = new URL(exportHref({ ...period, tab: "wheel" }), "http://localhost");
    url.searchParams.set("item", "joke");
    const data = await (await GET(new Request(url))).json();
    expect(data.players).toEqual([{ player_ref: "p1", nickname: "Старый ник" }]);
    expect(data.lucky_wheel.draws).toMatchObject([
      { player_ref: "p1", nickname_at_draw: "Старый ник", outcome: "pass", category: "material", issued_at: null },
      { player_ref: null, nickname_at_draw: "Гость", outcome: "joke", category: "joke", issued_at: null },
    ]);
    expect(data.lucky_wheel.summary).toMatchObject({
      draws: 2,
      spent_spins: 2,
      repeat_draws: 0,
      prize_wins: 1,
      material_prize_wins: 1,
      non_material_wins: 0,
      issued_merch_prizes: 0,
      pending_merch_prizes: 0,
    });
    expect(data.lucky_wheel.draws_by_outcome.find((item: { outcome: string }) => item.outcome === "pass")).toMatchObject({
      outcome: "pass",
      category: "material",
      count: 1,
      share_of_draws: 0.5,
      share_of_spent_spins: 0.5,
      target_probability: 0.03,
    });
    expect(data.lucky_wheel.fulfillment).toMatchObject({ merch_won: 0, merch_issued: 0, merch_pending: 0 });
    expect(data.lucky_wheel.weekly_cap_exhaustion).toHaveLength(1);
    expect(data.lucky_wheel.balance_segments).toBeDefined();
    expect(data.lucky_wheel.spin_grants).toEqual([]);
    expect(data.lucky_wheel.monthly_inventory[0]).toMatchObject({
      month: "2026-12", won_this_month: 4, remaining_this_month: 6, available_now: 2,
      weekly_cap: 3, won_this_week: 1, remaining_this_week: 2,
    });
  });

  it.each([["signed-out", 401], ["forbidden", 403]])("blocks %s access to the download", async (session, status) => {
    mocks.session.mockResolvedValue(session);
    const response = await GET(new Request(new URL(exportHref({ ...period, tab: "wheel" }), "http://localhost")));
    expect(response.status).toBe(status);
    expect(response.headers.get("Content-Disposition")).toBeNull();
    expect(mocks.activity).not.toHaveBeenCalled();
  });

  it.each(["", "&tab=all", "&tab=unknown"])("rejects missing or invalid tabs %s", async (suffix) => {
    const url = `http://localhost/analytics/export?from=2026-12-08&to=2026-12-12${suffix}`;
    expect((await GET(new Request(url))).status).toBe(400);
    expect(mocks.activity).not.toHaveBeenCalled();
  });

  it("rejects missing dates, invalid calendar days and reversed periods", async () => {
    expect(readExportPeriod(new URLSearchParams("from=2026-02-31&to=2026-03-01"))).toBeNull();
    expect(readExportPeriod(new URLSearchParams("from=2026-12-12"))).toBeNull();
    const response = await GET(new Request("http://localhost/analytics/export?tab=pass&from=2026-12-12&to=2026-12-08"));
    expect(response.status).toBe(400);
    expect(mocks.activity).not.toHaveBeenCalled();
  });
});
