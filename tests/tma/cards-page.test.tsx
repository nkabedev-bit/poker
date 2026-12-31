/**
 * @vitest-environment jsdom
 */
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import TMACardsPage from "@/app/tma/cards/page";
import type { TelegramWebApp } from "@/app/tma/layout";
import { buildCardSession, type CardSession } from "@/lib/cards/card-code";
import { getFinancePrices } from "@/lib/finance/player-charge";
import type { TournamentPlayer } from "@/lib/timer/types";

function createTelegramWebApp(): TelegramWebApp {
  return {
    initData: "mock-init",
    ready: vi.fn(),
    expand: vi.fn(),
    // A real client calls back once the admin closes the alert; a mock that stays silent
    // would test a screen nobody ever sees.
    showAlert: vi.fn((_message: string, callback?: () => void) => callback?.()),
    showConfirm: vi.fn(),
    HapticFeedback: {
      impactOccurred: vi.fn(),
      notificationOccurred: vi.fn(),
    },
    MainButton: {
      setText: vi.fn(),
      show: vi.fn(),
      hide: vi.fn(),
      onClick: vi.fn(),
      offClick: vi.fn(),
      showProgress: vi.fn(),
      hideProgress: vi.fn(),
    },
  };
}

/** The desk with cards on and nobody seated yet. */
function stubDesk() {
  const fetchMock = vi.fn(async (input: RequestInfo | URL) => {
    const url = String(input);
    if (url.startsWith("/api/tma/cards?")) return Response.json({ session: null });
    if (url.startsWith("/api/tma/cards")) return Response.json({ cardsEnabled: true, issued: [] });
    if (url.startsWith("/api/tma/event-signups")) return Response.json({ signups: [] });

    return Response.json({ players: [], tablesCount: 1 });
  });

  vi.stubGlobal("fetch", fetchMock);
  return fetchMock;
}

async function openManualEntry() {
  render(<TMACardsPage />);
  fireEvent.click(await screen.findByText("Ввести код вручную"));
}

describe("typing a card code at the desk", () => {
  beforeEach(() => {
    window.Telegram = { WebApp: createTelegramWebApp() };
  });

  afterEach(() => {
    cleanup();
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
    delete window.Telegram;
  });

  it("reads the club's own cards without picking anything", async () => {
    const fetchMock = stubDesk();
    await openManualEntry();

    fireEvent.change(screen.getByPlaceholderText("001"), { target: { value: "5" } });
    fireEvent.click(screen.getByText("Найти"));

    await waitFor(() =>
      expect(fetchMock.mock.calls.some(([url]) => String(url) === "/api/tma/cards?code=MJ-005")).toBe(
        true,
      ),
    );
  });

  // A guest card carries the same digits as one of the club's own, so the pack has to be
  // said out loud — otherwise G-005 looks up MJ-005 and finds the wrong player.
  it("reads a guest card once the desk picks the guest pack", async () => {
    const fetchMock = stubDesk();
    await openManualEntry();

    fireEvent.click(screen.getByLabelText("Карты G"));
    fireEvent.change(screen.getByPlaceholderText("001"), { target: { value: "5" } });
    fireEvent.click(screen.getByText("Найти"));

    await waitFor(() =>
      expect(fetchMock.mock.calls.some(([url]) => String(url) === "/api/tma/cards?code=G-005")).toBe(
        true,
      ),
    );
  });
});

// A night played without cards: the desk finds the walk-in by nickname and sends them to
// a chair, and used to be left with no idea which chair that was.
describe("seating a walk-in from the roster", () => {
  const WALK_IN = {
    id: "player-1",
    name: "Валет",
    cardCode: null,
    registrationNumber: 7,
    seat: null,
    status: "active" as const,
    table: null,
  };

  function stubRoster() {
    const fetchMock = vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input);
      if (url.startsWith("/api/tma/cards?")) return Response.json({ session: null });
      if (url.startsWith("/api/tma/cards")) return Response.json({ cardsEnabled: false, issued: [] });
      if (url.startsWith("/api/tma/event-signups")) return Response.json({ signups: [] });

      return Response.json({ players: [WALK_IN], seatsPerTable: 10, tablesCount: 3 });
    });

    vi.stubGlobal("fetch", fetchMock);
    return fetchMock;
  }

  beforeEach(() => {
    window.Telegram = { WebApp: createTelegramWebApp() };
  });

  afterEach(() => {
    cleanup();
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
    delete window.Telegram;
  });

  it("names the table and the seat once the player is sat down", async () => {
    stubRoster();
    render(<TMACardsPage />);

    fireEvent.click(await screen.findByText("Валет"));
    fireEvent.click(await screen.findByLabelText("Стол 2, место 4, свободно"));
    fireEvent.click(screen.getByRole("button", { name: /посадить за стол 2, место 4/i }));

    await waitFor(() => {
      expect(window.Telegram?.WebApp?.showAlert).toHaveBeenCalledWith(
        "Валет посажен за стол 2, место 4",
        expect.any(Function),
      );
    });
  });

  it("keeps the seating screen up until the admin acknowledges it", async () => {
    stubRoster();
    let acknowledge: (() => void) | undefined;
    window.Telegram!.WebApp!.showAlert = vi.fn((_message: string, callback?: () => void) => {
      acknowledge = callback;
    });

    render(<TMACardsPage />);

    fireEvent.click(await screen.findByText("Валет"));
    fireEvent.click(await screen.findByLabelText("Стол 2, место 4, свободно"));
    fireEvent.click(screen.getByRole("button", { name: /посадить за стол 2, место 4/i }));

    await waitFor(() => expect(acknowledge).toBeTypeOf("function"));
    expect(screen.getByText("Куда сажаем")).toBeTruthy();

    acknowledge!();
    await waitFor(() => expect(screen.queryByText("Куда сажаем")).toBeNull());
  });
});

// The desk works this list down all evening. Two complaints came from it: a tick pressed
// by mistake used to erase the player from the app, and a player who had busted was easy
// to miss on their way out because the row only whispered it in small print.
describe("the settling list", () => {
  const PRICES = getFinancePrices({ addonPrice: 500, buyIn: 1000, rebuyPrice: 1000 });

  function card(overrides: Partial<TournamentPlayer>, cardCode: string) {
    return buildCardSession(
      {
        addons: 0,
        bountyCount: 0,
        cardCode,
        finishPlace: null,
        id: cardCode,
        name: cardCode,
        rebuys: 0,
        seat: 1,
        stack: 20000,
        status: "active",
        table: 1,
        ...overrides,
      },
      cardCode,
      PRICES,
    );
  }

  function stubSettling(issued: CardSession[], profile: unknown = null) {
    const fetchMock = vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input);
      if (url.startsWith("/api/tma/client-profile")) return Response.json({ profile });
      if (url.startsWith("/api/tma/cards?")) return Response.json({ session: null });
      if (url.startsWith("/api/tma/cards")) return Response.json({ cardsEnabled: true, issued });
      if (url.startsWith("/api/tma/event-signups")) return Response.json({ signups: [] });

      return Response.json({ players: [], tablesCount: 1 });
    });

    vi.stubGlobal("fetch", fetchMock);
    return fetchMock;
  }

  beforeEach(() => {
    window.Telegram = { WebApp: createTelegramWebApp() };
  });

  afterEach(() => {
    cleanup();
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
    delete window.Telegram;
  });

  it("shouts who busted and who has already settled", async () => {
    stubSettling([
      card({ name: "Выбыл", status: "eliminated" }, "MJ-001"),
      card({ name: "Играет" }, "MJ-002"),
      card({ name: "Оплатил", paid: true }, "MJ-003"),
    ]);

    render(<TMACardsPage />);

    expect(await screen.findByText("ВЫБЫЛ")).toBeTruthy();
    expect(screen.getByText("ОПЛАЧЕНО")).toBeTruthy();
  });

  // The tick is what the admin presses by mistake, so the way back has to stay on screen.
  it("keeps a player who busted and paid on the list", async () => {
    stubSettling([card({ name: "Ушёл", paid: true, status: "eliminated" }, "MJ-004")]);

    render(<TMACardsPage />);

    expect(await screen.findByText("Ушёл")).toBeTruthy();
    expect(screen.getByText("Оплатил")).toBeTruthy();
  });

  it("asks for the payment method before sending the mark", async () => {
    const unpaid = card({ name: "Игрок" }, "MJ-010");
    const paid = { ...unpaid, paid: true, paymentMethod: "card" };
    const fetchMock = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      if (String(input) === "/api/tma/cards/paid" && init?.method === "POST") {
        return Response.json({ session: paid });
      }
      if (String(input) === "/api/tma/cards") {
        const saved = fetchMock.mock.calls.some(([url]) => url === "/api/tma/cards/paid");
        return Response.json({ cardsEnabled: true, issued: [saved ? paid : unpaid] });
      }
      return Response.json({});
    });
    vi.stubGlobal("fetch", fetchMock);

    // jsdom does not implement modal dialogs' showModal method.
    const prototype = window.HTMLDialogElement.prototype;
    Object.defineProperty(prototype, "showModal", {
      configurable: true,
      value(this: HTMLDialogElement) { this.open = true; },
    });

    try {
      render(<TMACardsPage />);
      const toggle = await screen.findByRole("button", { name: "Не оплатил" });
      fireEvent.click(toggle);
      let chooser = within(screen.getByRole("dialog", { name: "Как оплатил?" }));
      expect(chooser.getByRole("button", { name: "Перевод" })).toBeTruthy();
      expect(chooser.getByRole("button", { name: "Наличные" })).toBeTruthy();
      expect(fetchMock.mock.calls.some(([url]) => url === "/api/tma/cards/paid")).toBe(false);

      fireEvent.click(chooser.getByRole("button", { name: "Отмена" }));
      expect(screen.queryByRole("dialog")).toBeNull();

      fireEvent.click(toggle);
      chooser = within(screen.getByRole("dialog", { name: "Как оплатил?" }));
      fireEvent.click(chooser.getByRole("button", { name: "Карта" }));

      await screen.findByText(/· Карта/);
      expect(fetchMock).toHaveBeenCalledWith(
        "/api/tma/cards/paid",
        expect.objectContaining({
          body: JSON.stringify({ cardCode: "MJ-010", paid: true, paymentMethod: "card", playerId: unpaid.playerId }),
        }),
      );
      expect(screen.queryByRole("dialog")).toBeNull();
    } finally {
      Reflect.deleteProperty(prototype, "showModal");
    }
  });

  it("counts how many still owe rather than how long the list is", async () => {
    stubSettling([
      card({ name: "Играет" }, "MJ-005"),
      card({ name: "Оплатил", paid: true }, "MJ-006"),
    ]);

    render(<TMACardsPage />);

    expect(await screen.findByText("· не оплатили 1")).toBeTruthy();
  });

  // The settled block is ordered by the time of payment, so the row says it.
  it("says when a settled player paid, in Moscow time", async () => {
    stubSettling([
      card({ name: "Оплатил", paid: true, paidAt: "2026-09-25T18:43:00.000Z" }, "MJ-007"),
    ]);

    render(<TMACardsPage />);

    expect(await screen.findByText(/оплатил в 21:43/)).toBeTruthy();
  });

  // A player who busted and left owing has to be called back, and the desk used to have
  // no way to find their number in the app.
  it("opens the questionnaire of a player tapped in the list", async () => {
    const fetchMock = stubSettling(
      [card({ accountId: "account-1", name: "Ушёл", status: "eliminated" }, "MJ-008")],
      {
        birthDate: "14.06.1990",
        discoverySource: "Друзья",
        displayName: "Ушёл",
        freeEntries: 0,
        fullName: "Иван Иванов",
        notificationsConsent: true,
        phone: "+7 (911) 000-00-00",
        ratingConsent: true,
        submittedAt: "2026-08-01T10:00:00.000Z",
        telegramId: 555,
        username: "ace",
      },
    );
    const openTelegramLink = vi.fn();
    window.Telegram!.WebApp!.openTelegramLink = openTelegramLink;

    render(<TMACardsPage />);
    fireEvent.click(await screen.findByText("Ушёл"));

    await screen.findByText("Иван Иванов");
    expect(fetchMock).toHaveBeenCalledWith(
      "/api/tma/client-profile?userId=account-1",
      expect.anything(),
    );
    expect(
      screen.getByRole("link", { name: "+7 (911) 000-00-00" }).getAttribute("href"),
    ).toBe("tel:+79110000000");

    fireEvent.click(screen.getByRole("button", { name: "@ace" }));
    expect(openTelegramLink).toHaveBeenCalledWith("https://t.me/ace");
  });

  // A walk-in the desk typed in by hand may have no club account to look up.
  it("says so when the player has no account to open", async () => {
    const fetchMock = stubSettling([card({ name: "Гость" }, "MJ-009")]);

    render(<TMACardsPage />);
    fireEvent.click(await screen.findByText("Гость"));

    expect(await screen.findByText(/анкеты нет/)).toBeTruthy();
    expect(
      fetchMock.mock.calls.some(([url]) => String(url).startsWith("/api/tma/client-profile")),
    ).toBe(false);
  });
});

// A card read at the desk opens that player's bill. The desk used to be able to scan the
// next card straight over it; the bill must never become a screen with no way out.
describe("a scanned card's bill", () => {
  const PRICES = getFinancePrices({ addonPrice: 500, buyIn: 1000, rebuyPrice: 1000 });
  const SCANNED = buildCardSession(
    {
      addons: 0,
      bountyCount: 0,
      cardCode: "MJ-005",
      finishPlace: null,
      id: "player-5",
      name: "Держатель",
      rebuys: 0,
      seat: 1,
      stack: 20000,
      status: "active",
      table: 1,
    },
    "MJ-005",
    PRICES,
  );

  beforeEach(() => {
    window.Telegram = { WebApp: createTelegramWebApp() };
    vi.stubGlobal(
      "fetch",
      vi.fn(async (input: RequestInfo | URL) => {
        const url = String(input);
        if (url.startsWith("/api/tma/cards?")) return Response.json({ session: SCANNED });
        if (url.startsWith("/api/tma/cards")) return Response.json({ cardsEnabled: true, issued: [SCANNED] });
        if (url.startsWith("/api/tma/event-signups")) return Response.json({ signups: [] });

        return Response.json({ players: [], tablesCount: 1 });
      }),
    );
  });

  afterEach(() => {
    cleanup();
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
    delete window.Telegram;
  });

  async function scanByHand() {
    await openManualEntry();
    fireEvent.change(screen.getByPlaceholderText("001"), { target: { value: "5" } });
    fireEvent.click(screen.getByText("Найти"));
    await screen.findByText("Принять карту обратно");
  }

  it("lets the desk go back to the cashier without taking the card", async () => {
    await scanByHand();

    fireEvent.click(screen.getByRole("button", { name: /Касса/ }));

    expect(await screen.findByText("Сканировать карту")).toBeTruthy();
    expect(screen.queryByText("Принять карту обратно")).toBeNull();
  });

  it("offers to scan the next card straight from the bill", async () => {
    await scanByHand();

    expect(screen.getByRole("button", { name: /Сканировать другую карту/ })).toBeTruthy();
  });
});

describe("offering to spend a free pass at payment", () => {
  const PRICES = getFinancePrices({ addonPrice: 500, buyIn: 1000, rebuyPrice: 1000 });
  const PROMPT_TEXT =
    "У игрока есть бесплатная проходка, но при этом стоит платный вход. Списать бесплатную проходку?";

  function makeCard(
    overrides: Partial<TournamentPlayer>,
    cardCode: string,
    canSpendFreePass = true,
  ) {
    return buildCardSession(
      {
        accountId: "account-1",
        addons: 0,
        bountyCount: 0,
        cardCode,
        finishPlace: null,
        id: cardCode,
        name: "Игрок с проходкой",
        rebuys: 0,
        seat: 1,
        stack: 20000,
        status: "active",
        statusGames: 5,
        table: 1,
        ...overrides,
      },
      cardCode,
      PRICES,
      { canSpendFreePass },
    );
  }

  beforeEach(() => {
    window.Telegram = { WebApp: createTelegramWebApp() };
    Object.defineProperty(window.HTMLDialogElement.prototype, "showModal", {
      configurable: true,
      value(this: HTMLDialogElement) {
        this.open = true;
      },
    });
  });

  afterEach(() => {
    cleanup();
    Reflect.deleteProperty(window.HTMLDialogElement.prototype, "showModal");
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
    delete window.Telegram;
  });

  it("spends the pass and marks a 0 ₽ bill paid right away when «Списать» is chosen", async () => {
    const unpaid = makeCard({}, "MJ-020");
    const settled = makeCard(
      { freePass: "regular", freePassAtPayment: true, paid: true, paymentMethod: null },
      "MJ-020",
      false,
    );
    const fetchMock = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      if (String(input) === "/api/tma/cards/paid" && init?.method === "POST") {
        return Response.json({ session: settled });
      }
      if (String(input) === "/api/tma/cards") {
        const saved = fetchMock.mock.calls.some(([url]) => url === "/api/tma/cards/paid");
        return Response.json({ cardsEnabled: true, issued: [saved ? settled : unpaid] });
      }
      return Response.json({});
    });
    vi.stubGlobal("fetch", fetchMock);

    render(<TMACardsPage />);
    fireEvent.click(await screen.findByRole("button", { name: "Не оплатил" }));

    const prompt = within(screen.getByRole("dialog", { name: PROMPT_TEXT }));
    expect(prompt.getByRole("button", { name: "Списать" })).toBeTruthy();
    expect(prompt.getByRole("button", { name: "Не списывать" })).toBeTruthy();

    fireEvent.click(prompt.getByRole("button", { name: "Списать" }));

    await screen.findByText("ОПЛАЧЕНО");
    expect(fetchMock).toHaveBeenCalledWith(
      "/api/tma/cards/paid",
      expect.objectContaining({
        body: JSON.stringify({
          cardCode: "MJ-020",
          paid: true,
          paymentMethod: null,
          playerId: unpaid.playerId,
          spendPass: true,
        }),
      }),
    );
    expect(screen.queryByRole("dialog")).toBeNull();
  });

  it("asks how the remaining balance was paid when re-entries stay after «Списать»", async () => {
    const unpaid = makeCard({ rebuys: 1 }, "MJ-021");
    const settled = makeCard(
      {
        freePass: "regular",
        freePassAtPayment: true,
        paid: true,
        paymentMethod: "transfer",
        rebuys: 1,
      },
      "MJ-021",
      false,
    );
    const fetchMock = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      if (String(input) === "/api/tma/cards/paid" && init?.method === "POST") {
        return Response.json({ session: settled });
      }
      if (String(input) === "/api/tma/cards") {
        const saved = fetchMock.mock.calls.some(([url]) => url === "/api/tma/cards/paid");
        return Response.json({ cardsEnabled: true, issued: [saved ? settled : unpaid] });
      }
      return Response.json({});
    });
    vi.stubGlobal("fetch", fetchMock);

    render(<TMACardsPage />);
    fireEvent.click(await screen.findByRole("button", { name: "Не оплатил" }));

    const prompt = within(screen.getByRole("dialog", { name: PROMPT_TEXT }));
    fireEvent.click(prompt.getByRole("button", { name: "Списать" }));

    const chooser = within(screen.getByRole("dialog", { name: "Как оплатил?" }));
    expect(chooser.getByText(/1\s*000\s*₽/)).toBeTruthy();
    fireEvent.click(chooser.getByRole("button", { name: "Перевод" }));

    await screen.findByText(/· Перевод/);
    expect(fetchMock).toHaveBeenCalledWith(
      "/api/tma/cards/paid",
      expect.objectContaining({
        body: JSON.stringify({
          cardCode: "MJ-021",
          paid: true,
          paymentMethod: "transfer",
          playerId: unpaid.playerId,
          spendPass: true,
        }),
      }),
    );
  });

  it("proceeds to regular payment for the full bill when «Не списывать» is chosen", async () => {
    const unpaid = makeCard({}, "MJ-022");
    const settled = { ...unpaid, canSpendFreePass: false, paid: true, paymentMethod: "cash" as const };
    const fetchMock = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      if (String(input) === "/api/tma/cards/paid" && init?.method === "POST") {
        return Response.json({ session: settled });
      }
      if (String(input) === "/api/tma/cards") {
        const saved = fetchMock.mock.calls.some(([url]) => url === "/api/tma/cards/paid");
        return Response.json({ cardsEnabled: true, issued: [saved ? settled : unpaid] });
      }
      return Response.json({});
    });
    vi.stubGlobal("fetch", fetchMock);

    render(<TMACardsPage />);
    fireEvent.click(await screen.findByRole("button", { name: "Не оплатил" }));

    const prompt = within(screen.getByRole("dialog", { name: PROMPT_TEXT }));
    fireEvent.click(prompt.getByRole("button", { name: "Не списывать" }));

    const chooser = within(screen.getByRole("dialog", { name: "Как оплатил?" }));
    expect(chooser.getByText(/1\s*000\s*₽/)).toBeTruthy();
    fireEvent.click(chooser.getByRole("button", { name: "Наличные" }));

    await screen.findByText(/· Наличные/);
    expect(fetchMock).toHaveBeenCalledWith(
      "/api/tma/cards/paid",
      expect.objectContaining({
        body: JSON.stringify({
          cardCode: "MJ-022",
          paid: true,
          paymentMethod: "cash",
          playerId: unpaid.playerId,
        }),
      }),
    );
  });
});
