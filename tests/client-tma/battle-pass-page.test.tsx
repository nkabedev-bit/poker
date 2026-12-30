/**
 * @vitest-environment jsdom
 */
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { dealerPredictions } from "@/app/client/lucky-wheel/predictions";

const router = vi.hoisted(() => ({ back: vi.fn(), push: vi.fn(), replace: vi.fn() }));
const nav = vi.hoisted(() => ({ pathname: "/client" }));

vi.mock("next/navigation", () => ({
  usePathname: () => nav.pathname,
  useRouter: () => router,
}));
vi.mock("next/script", () => ({ default: () => null }));

const { default: ClientLayout } = await import("@/app/client/layout");
const { default: ClientBattlePassPage } = await import("@/app/client/battle-pass/page");
const { default: ClientLuckyWheelPage } = await import("@/app/client/lucky-wheel/page");
const { ReviewRequest } = await import("@/app/client/lucky-wheel/review-request");
const { WheelLaunchIntro } = await import("@/app/client/_components/wheel-launch-intro");

const state = {
  active: true,
  week: "2026-12-28T09:00:00Z",
  knockouts: 2,
  games: 3,
  bestPlace: 14,
  completed: ["knockouts-2", "visits-2", "top-20"],
  rewards: [3],
  spins: 1,
  lastPrize: null,
};

describe("client mini-app: Боевой пропуск", () => {
  beforeEach(() => {
    nav.pathname = "/client";
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue({ ok: true, json: async () => state }));
    (window as unknown as { Telegram?: unknown }).Telegram = {
      WebApp: {
        initData: "mock-init",
        initDataUnsafe: { user: { id: 1 } },
        ready: vi.fn(),
        expand: vi.fn(),
        showAlert: vi.fn(),
      },
    };
  });

  afterEach(() => {
    cleanup();
    vi.unstubAllGlobals();
    delete (window as unknown as { Telegram?: unknown }).Telegram;
  });

  it("sits third in the tab bar, between the tournaments and the profile", async () => {
    render(<ClientLayout>screen</ClientLayout>);

    const tabs = within(await screen.findByRole("navigation", { name: "Нижнее меню" })).getAllByRole("link");

    expect(tabs.map((tab) => tab.getAttribute("aria-label"))).toEqual([
      "Главная",
      "Турниры",
      "Боевой пропуск",
      "Колесо удачи",
      "Профиль",
    ]);
    expect(tabs[2].getAttribute("href")).toBe("/client/battle-pass");
  });

  it("shows the server's progress and links an earned spin to the wheel", async () => {
    render(<ClientBattlePassPage />);

    expect(screen.getByRole("heading", { level: 1, name: "Боевой пропуск" })).toBeTruthy();
    expect(await screen.findByText("Получено")).toBeTruthy();
    expect(screen.getByRole("progressbar").getAttribute("aria-valuenow")).toBe("3");
    expect(screen.getByText("У вас 2 нокаута")).toBeTruthy();
    expect(screen.getByText("У вас 3 игры")).toBeTruthy();
    expect(screen.getByText("Лучшее место — 14")).toBeTruthy();
    expect(screen.getByText("В рейтинг Series")).toBeTruthy();
    expect(screen.getByText("2 проходки")).toBeTruthy();
    expect(screen.getByRole("link", { name: "Колесо удачи" }).getAttribute("href")).toBe("/client/lucky-wheel");
    const goals = screen.getAllByRole("button", { name: /нокаут/ });
    expect(goals.map((goal) => goal.textContent)).toEqual(["2 нокаута", "4 нокаута", "6 нокаутов"]);
    expect(goals.map((goal) => goal.dataset.done)).toEqual(["true", "false", "false"]);
    for (const goal of goals) {
      fireEvent.click(goal);
      expect(screen.getByText(`Сделайте ${goal.textContent} за неделю.`)).toBeTruthy();
    }
    expect(screen.queryByRole("button", { name: /зачесть/i })).toBeNull();
  });

  it.each([
    [0, 0, "У вас 0 нокаутов", "У вас 0 игр"],
    [1.5, 1, "У вас 1,5 нокаута", "У вас 1 игра"],
    [11, 5, "У вас 11 нокаутов", "У вас 5 игр"],
  ])("shows weekly totals for %s knockouts and %s games", async (knockouts, games, koText, gamesText) => {
    vi.mocked(fetch).mockResolvedValueOnce(Response.json({ ...state, knockouts, games, bestPlace: null, completed: [] }));
    render(<ClientBattlePassPage />);
    expect(await screen.findByText(koText)).toBeTruthy();
    expect(screen.getByText(gamesText)).toBeTruthy();
    expect(screen.getByText("Пока нет результата")).toBeTruthy();
  });

  it("keeps the wheel closed up to its launch", async () => {
    vi.mocked(fetch).mockResolvedValueOnce(Response.json({ ...state, active: false, spins: 0 }));
    render(<ClientLuckyWheelPage />);
    expect(await screen.findByText("Открытие 7 декабря в 12:00 МСК")).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Крутить рулетку" })).toBeNull();
  });

  it("renders a server draw and keeps inventory off the wheel", async () => {
    vi.stubGlobal("matchMedia", vi.fn().mockReturnValue({ matches: true }));
    vi.mocked(fetch).mockImplementation(async (url, options) => {
      if (url === "/api/client-tma/battle-pass/review") return Response.json({ status: null });
      if (options?.method === "POST") return Response.json({ prize: "pass", spins: 0 });
      return Response.json(state);
    });

    render(<ClientLuckyWheelPage />);
    fireEvent.click(await screen.findByRole("button", { name: "Крутить рулетку" }));

    expect(await screen.findByText("Проходка уже в профиле.")).toBeTruthy();
    expect(screen.getByRole("button", { name: "Спины закончились" })).toHaveProperty("disabled", true);
    expect(fetch).toHaveBeenCalledWith("/api/client-tma/battle-pass", expect.objectContaining({ method: "POST" }));
    expect(screen.queryByText(/в месяц|лимит/)).toBeNull();
  });

  it("submits a review screenshot and shows the pending decision", async () => {
    let status: "pending" | null = null;
    vi.mocked(fetch).mockImplementation(async (_url, options) => {
      if (options?.method === "POST") status = "pending";
      return Response.json({ status });
    });
    render(<ReviewRequest />);
    const form = screen.getByText("1 спин за отзыв в 2ГИС").closest("details")!;
    form.open = true;
    expect(screen.getByRole("link", { name: "Открыть карточку клуба в 2ГИС" }).getAttribute("href"))
      .toBe("https://go.2gis.com/rnFrI");
    const screenshot = new File(["example"], "review.jpg", { type: "image/jpeg" });
    fireEvent.change(screen.getByLabelText(/прикрепите скриншот/i), { target: { files: [screenshot] } });
    fireEvent.submit(screen.getByRole("button", { name: "Отправить на проверку" }).closest("form")!);

    expect(await screen.findByText("Заявка на проверке.")).toBeTruthy();
    const upload = vi.mocked(fetch).mock.calls.find(([, options]) => options?.method === "POST");
    expect((upload?.[1]?.body as FormData).get("screenshot")).toEqual(screenshot);
  });

  it("offers 200 distinct non-empty dealer predictions", () => {
    const predictions = dealerPredictions.map((text) => text.trim());
    expect(predictions).toHaveLength(200);
    expect(predictions).not.toContain("");
    expect(new Set(predictions).size).toBe(predictions.length);
  });

  it("chooses a dealer prediction from the full list when that sector wins", async () => {
    vi.stubGlobal("matchMedia", vi.fn().mockReturnValue({ matches: true }));
    vi.mocked(fetch).mockImplementation(async (url, options) => {
      if (url === "/api/client-tma/battle-pass/review") return Response.json({ status: null });
      if (options?.method === "POST") return Response.json({ prize: "joke", spins: 0 });
      return Response.json(state);
    });

    const random = vi.spyOn(Math, "random").mockReturnValue(0.999);
    try {
      render(<ClientLuckyWheelPage />);
      fireEvent.click(await screen.findByRole("button", { name: "Крутить рулетку" }));

      const prediction = await screen.findByText(dealerPredictions[dealerPredictions.length - 1]);
      expect(within(prediction.parentElement!).getByText("Покерное предсказание")).toBeTruthy();
    } finally {
      random.mockRestore();
    }
  });

  it("opens the centered intro for eligible players and acknowledges it", async () => {
    vi.mocked(fetch).mockImplementation(async (_url, options) =>
      options?.method === "POST" ? new Response(null, { status: 204 }) : Response.json({ show: true }),
    );
    const { container } = render(<WheelLaunchIntro initData="mock-init" />);
    const dialog = container.querySelector("dialog")!;
    // jsdom does not implement the modal dialog top layer.
    dialog.showModal = () => { dialog.open = true; };
    dialog.close = () => { dialog.open = false; };
    const intro = await screen.findByRole("dialog", { name: "Колесо удачи уже в приложении!" });
    expect(intro).toHaveProperty("open", true);
    fireEvent.click(within(intro).getByRole("button", { name: "Понятно" }));
    await waitFor(() => expect(intro).toHaveProperty("open", false));
    expect(fetch).toHaveBeenLastCalledWith("/api/client-tma/battle-pass/intro", expect.objectContaining({ method: "POST" }));
  });

  it("prioritizes the winning plate notice and acknowledges it on the way to the profile", async () => {
    const plateDrawId = "00000000-0000-4000-8000-000000000033";
    router.push.mockClear();
    vi.mocked(fetch).mockImplementation(async (_url, options) =>
      options?.method === "POST" ? new Response(null, { status: 204 }) : Response.json({ show: true, plateDrawId }),
    );
    const { container } = render(<WheelLaunchIntro initData="mock-init" />);
    const dialog = container.querySelector("dialog")!;
    dialog.showModal = () => { dialog.open = true; };
    dialog.close = () => { dialog.open = false; };

    const notice = await screen.findByRole("dialog", { name: "Вы выиграли Лудоплашку!" });
    expect(within(notice).getByText(/уже в вашем профиле/)).toBeTruthy();
    fireEvent.click(within(notice).getByRole("button", { name: "Моя плашка" }));

    expect(router.push).toHaveBeenCalledWith("/client/profile/plate");
    expect(fetch).toHaveBeenLastCalledWith("/api/client-tma/battle-pass/intro", expect.objectContaining({
      method: "POST",
      body: JSON.stringify({ plateDrawId }),
    }));
    await waitFor(() => expect(dialog.open).toBe(false));
  });
});
