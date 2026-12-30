/** @vitest-environment jsdom */
import { cleanup, render, screen, within } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";
import { PassReport } from "@/app/analytics/pass-report";
import { WheelReport } from "@/app/analytics/wheel-report";
import { FilterBar, TournamentLinks } from "@/app/analytics/report-ui";
import { readFilters, reportBounds } from "@/lib/analytics/filters";
import type { Reward } from "@/lib/analytics/report";
import type { WheelPlayerBalance } from "@/lib/analytics/wheel-balances";

const today = "2026-12-15";
const gameStart = "2026-12-11T21:15:00.000Z";
const account = (index: number) => `00000000-0000-4000-8000-${String(index).padStart(12, "0")}`;

const spin: Reward = {
  milestone: 3, account_id: account(1), player_name: "Туз",
  week_start: "2026-12-14T09:00:00Z", created_at: "2026-12-14T22:00:00Z",
};
const rewards: Reward[] = [
  spin,
  { ...spin, player_name: "Старый ник", week_start: "2026-12-07T09:00:00Z", created_at: "2026-12-10T12:00:00Z" },
  { ...spin, milestone: 6, account_id: account(17), player_name: "Только Series" },
  ...Array.from({ length: 15 }, (_, index) => ({
    ...spin, account_id: account(index + 2), player_name: `Игрок ${String(index + 2).padStart(2, "0")}`,
  })),
];

function urlOf(link: HTMLElement) {
  return new URL((link as HTMLAnchorElement).href);
}

function passReport(url = new URL("https://example.test/analytics?from=2026-12-01&to=2026-12-15")) {
  const filters = readFilters(Object.fromEntries(url.searchParams), today);
  const { from, to } = reportBounds(filters);
  const issued = rewards.filter(({ created_at }) =>
    Date.parse(created_at) >= Date.parse(from) && Date.parse(created_at) < Date.parse(to));
  return <PassReport filters={filters} tasks={[]} played={[]} progress={[]} rewards={issued} />;
}

afterEach(cleanup);

describe("Analytics navigation", () => {
  it("offers calendar weeks and months across the year boundary", () => {
    const day = "2027-01-03";
    render(<FilterBar filters={readFilters({}, day)} today={day} />);
    const links = within(screen.getByLabelText("Быстрый выбор периода")).getAllByRole("link");
    expect(links.map((link) => {
      const params = urlOf(link).searchParams;
      return [link.textContent, params.get("from"), params.get("to")];
    })).toEqual([
      ["Эта неделя", "2026-12-28", day],
      ["Прошлая неделя", "2026-12-21", "2026-12-27"],
      ["Этот месяц", "2027-01-01", day],
      ["Прошлый месяц", "2026-12-01", "2026-12-31"],
    ]);
    expect(links[0].getAttribute("aria-current")).toBe("true");
  });

  it("opens all recipients of a reward, groups repeat awards and links to the next page", () => {
    const { rerender } = render(passReport());
    const spinUrl = urlOf(screen.getByRole("link", { name: /Спин/ }));
    expect(spinUrl.hash).toBe("#reward-recipients");
    rerender(passReport(spinUrl));

    const detail = within(screen.getByRole("region", { name: "Получатели награды «Спин»" }));
    expect(detail.getByText("Игроков: 16 · начислений: 17 за выбранный период")).toBeTruthy();
    const playerRow = within(detail.getByRole("row", { name: /Туз/ }));
    expect(playerRow.getByRole("cell", { name: "2" })).toBeTruthy();
    expect(detail.queryByText("Старый ник")).toBeNull();
    expect(detail.queryByText("Только Series")).toBeNull();

    const wheel = urlOf(playerRow.getByRole("link", { name: "Прокруты" }));
    expect(Object.fromEntries(wheel.searchParams)).toMatchObject({ tab: "wheel", player: account(1), to: today });
    expect(wheel.searchParams.has("reward")).toBe(false);

    rerender(passReport(urlOf(detail.getByRole("link", { name: "Следующая страница" }))));
    expect(detail.getByRole("link", { name: "Игрок 16" })).toBeTruthy();
    expect(detail.queryByText("Туз")).toBeNull();
  });

  it("keeps the selected period and player search, and can clear the player filter or open an empty reward", () => {
    const { rerender } = render(passReport(new URL("https://example.test/analytics?from=2026-12-11&to=2026-12-15&q=Туз")));
    const spinUrl = urlOf(screen.getByRole("link", { name: /Спин/ }));
    expect(Object.fromEntries(spinUrl.searchParams)).toMatchObject({ from: "2026-12-11", to: today, q: "Туз", reward: "3" });
    rerender(passReport(spinUrl));
    const spinDetail = within(screen.getByRole("region", { name: "Получатели награды «Спин»" }));
    expect(spinDetail.getByText("Игроков: 1 · начислений: 1 за выбранный период")).toBeTruthy();
    const allUrl = urlOf(spinDetail.getByRole("link", { name: "Все получатели" }));
    expect(allUrl.searchParams.has("q")).toBe(false);
    expect(allUrl.searchParams.get("reward")).toBe("3");

    rerender(passReport(urlOf(screen.getByRole("link", { name: /Две проходки/ }))));
    const empty = within(screen.getByRole("region", { name: "Получатели награды «Две проходки»" }));
    expect(empty.getByText("По выбранным фильтрам получателей нет.")).toBeTruthy();
    expect(urlOf(empty.getByRole("link", { name: "Все награды" })).hash).toBe("#issued-rewards");
  });

  it("compares actual-start reports by tournament and scheduled signups by Moscow day", () => {
    const filters = readFilters({ tab: "attendance", player: account(1), item: "first" }, today);
    const { rerender } = render(<TournamentLinks filters={filters} game={gameStart} />);
    const revenue = urlOf(screen.getByRole("link", { name: "Выручка" })).searchParams;
    expect(Object.fromEntries(revenue)).toMatchObject({ tab: "revenue", game: gameStart, player: account(1), to: today });
    expect(revenue.has("item")).toBe(false);
    const signups = urlOf(screen.getByRole("link", { name: "Записи за день" })).searchParams;
    expect(Object.fromEntries(signups)).toMatchObject({ tab: "signups", from: "2026-12-12", to: "2026-12-12" });
    expect(signups.has("game")).toBe(false);

    rerender(<TournamentLinks filters={readFilters({ tab: "signups", game: gameStart }, today)} game={gameStart} />);
    const attendance = urlOf(screen.getByRole("link", { name: "Посещаемость за день" })).searchParams;
    expect(attendance.get("from")).toBe("2026-12-12");
    expect(attendance.has("game")).toBe(false);
  });

  it("filters period grants by player but keeps weekly limits club-wide", () => {
    const filters = readFilters({ tab: "wheel", player: account(1) }, today);
    const grants = ["Туз", "Дама"].map((player_name, i) => ({
      player_name, account_id: account(i + 1), source: "review" as const, granted_at: gameStart,
    }));
    render(<WheelReport filters={filters} stock={[]} balances={[]} spinGrants={grants}
      draws={[{ ...grants[1], id: "d", created_at: gameStart, prize: "hoodie" }]} />);
    expect(screen.getByText(/за выбранный период без достижений 1/)).toBeTruthy();
    expect(screen.getByRole("region", { name: "Недельные лимиты призов" }).textContent).toContain("(#1)");
  });

  it("switches to wheel spin balances sub-tab and links back to a player's draw log", () => {
    const balances: WheelPlayerBalance[] = [
      {
        account_id: account(1), player_name: "Туз", balance: 3, earned: 4, spent: 1,
        battle_pass_spins: 2, review_spins: 1, game_time_spins: 1, referral_spins: 0, return_spins: 0,
        achievement_spins: 0, locked_achievement_spins: 0,
        last_draw_at: "2026-12-14T20:00:00Z",
      },
      {
        account_id: account(2), player_name: "Дама", balance: 0, earned: 1, spent: 1,
        battle_pass_spins: 1, review_spins: 0, game_time_spins: 0, referral_spins: 0, return_spins: 0,
        achievement_spins: 0, locked_achievement_spins: 0,
        last_draw_at: "2026-12-13T20:00:00Z",
      },
    ];
    const renderWheel = (url = new URL("https://example.test/analytics?tab=wheel")) => {
      const filters = readFilters(Object.fromEntries(url.searchParams), today);
      return <WheelReport filters={filters} draws={[]} stock={[]} balances={balances} />;
    };

    const { rerender } = render(renderWheel());
    const balancesTab = urlOf(screen.getByRole("link", { name: /Баланс прокрутов/ }));
    expect(balancesTab.searchParams.get("wheelView")).toBe("balances");

    rerender(renderWheel(balancesTab));
    const table = within(screen.getByRole("region", { name: "Актуальный баланс прокрутов" }));
    expect(table.getByRole("link", { name: "Туз" })).toBeTruthy();
    expect(table.queryByRole("link", { name: "Дама" })).toBeNull();

    const drawsLink = urlOf(table.getByRole("link", { name: "Прокруты" }));
    expect(drawsLink.searchParams.get("tab")).toBe("wheel");
    expect(drawsLink.searchParams.get("player")).toBe(account(1));
    expect(drawsLink.searchParams.has("wheelView")).toBe(false);

    // Clicking a spin source filters players by that source (including 0-balance players)
    const bpSourceLink = urlOf(screen.getByRole("link", { name: /Боевой пропуск/ }));
    expect(bpSourceLink.searchParams.get("wheelView")).toBe("balances");
    expect(bpSourceLink.searchParams.get("spinSource")).toBe("battle_pass");
    rerender(renderWheel(bpSourceLink));
    const filteredTable = within(screen.getByRole("region", { name: "Актуальный баланс прокрутов" }));
    expect(filteredTable.getByRole("link", { name: "Туз" })).toBeTruthy();
    expect(filteredTable.getByRole("link", { name: "Дама" })).toBeTruthy();
  });
});
