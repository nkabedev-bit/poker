/**
 * @vitest-environment jsdom
 */
import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { TMA_POLL_INTERVAL_MS } from "@/app/tma/use-visible-polling";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import TMAEliminationsPage from "@/app/tma/eliminations/page";
import type { TelegramWebApp } from "@/app/tma/layout";

function createTelegramWebApp(): TelegramWebApp {
  return {
    initData: "mock-init",
    ready: vi.fn(),
    expand: vi.fn(),
    showAlert: vi.fn(),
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

describe("TMAEliminationsPage", () => {
  beforeEach(() => {
    window.Telegram = { WebApp: createTelegramWebApp() };
    localStorage.clear();
  });

  afterEach(() => {
    cleanup();
    vi.restoreAllMocks();
    vi.useRealTimers();
    delete window.Telegram;
  });

  it("records no re-entry without asking when re-entry is closed", async () => {
    let mainButtonClick: (() => void) | null = null;
    vi.mocked(window.Telegram!.WebApp!.MainButton.onClick).mockImplementation((callback) => {
      mainButtonClick = callback;
    });

    const fetchMock = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      if (String(input) === "/api/tma/players") {
        return Response.json({
          isBounty: false,
          reentryAvailable: false,
          players: [{ id: "player-1", name: "Player 1", status: "active" }],
        });
      }

      if (String(input) === "/api/tma/eliminations" && init?.method === "POST") {
        return Response.json({ elimination: { id: "elim-1" } });
      }

      return Response.json({ ok: true });
    });
    vi.stubGlobal("fetch", fetchMock);

    render(<TMAEliminationsPage />);

    fireEvent.click(await screen.findByRole("button", { name: /player 1/i }));
    await screen.findByText(/всё верно/i);

    await waitFor(() => expect(mainButtonClick).toBeTypeOf("function"));
    act(() => {
      mainButtonClick?.();
    });

    await waitFor(() => {
      expect(fetchMock).toHaveBeenCalledWith(
        "/api/tma/eliminations",
        expect.objectContaining({
          method: "POST",
          body: expect.stringContaining('"uses_reentry":false'),
        }),
      );
    });
    expect(screen.queryByText(/использует ли игрок ре-энтри/i)).toBeNull();
  });

  it("tells the admin what the server refused, not just a status code", async () => {
    let mainButtonClick: (() => void) | null = null;
    vi.mocked(window.Telegram!.WebApp!.MainButton.onClick).mockImplementation((callback) => {
      mainButtonClick = callback;
    });

    const fetchMock = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      if (String(input) === "/api/tma/players") {
        return Response.json({
          isBounty: false,
          reentryAvailable: false,
          players: [{ id: "player-1", name: "Player 1", status: "active" }],
        });
      }

      if (String(input) === "/api/tma/eliminations" && init?.method === "POST") {
        return Response.json({ error: "Tournament extras not found" }, { status: 500 });
      }

      return Response.json({ ok: true });
    });
    vi.stubGlobal("fetch", fetchMock);

    render(<TMAEliminationsPage />);

    fireEvent.click(await screen.findByRole("button", { name: /player 1/i }));
    await screen.findByText(/всё верно/i);

    await waitFor(() => expect(mainButtonClick).toBeTypeOf("function"));
    act(() => {
      mainButtonClick?.();
    });

    await waitFor(() => {
      expect(window.Telegram!.WebApp!.showAlert).toHaveBeenCalledWith(
        expect.stringContaining("Tournament extras not found"),
      );
    });
    expect(window.Telegram!.WebApp!.showAlert).toHaveBeenCalledWith(
      expect.stringContaining("Вылет НЕ записан"),
    );
  });

  it("records no re-entry without asking when the player reached the re-entry limit", async () => {
    let mainButtonClick: (() => void) | null = null;
    vi.mocked(window.Telegram!.WebApp!.MainButton.onClick).mockImplementation((callback) => {
      mainButtonClick = callback;
    });

    const fetchMock = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      if (String(input) === "/api/tma/players") {
        return Response.json({
          isBounty: false,
          maxReentries: 2,
          reentryAvailable: true,
          reentryEnabled: true,
          players: [{ id: "player-1", name: "Player 1", rebuys: 2, status: "active" }],
        });
      }

      if (String(input) === "/api/tma/eliminations" && init?.method === "POST") {
        return Response.json({ elimination: { id: "elim-1" } });
      }

      return Response.json({ ok: true });
    });
    vi.stubGlobal("fetch", fetchMock);

    render(<TMAEliminationsPage />);

    fireEvent.click(await screen.findByRole("button", { name: /player 1/i }));
    await screen.findByText(/всё верно/i);

    await waitFor(() => expect(mainButtonClick).toBeTypeOf("function"));
    act(() => {
      mainButtonClick?.();
    });

    await waitFor(() => {
      expect(fetchMock).toHaveBeenCalledWith(
        "/api/tma/eliminations",
        expect.objectContaining({
          method: "POST",
          body: expect.stringContaining('"uses_reentry":false'),
        }),
      );
    });
    expect(screen.queryByText(/использует ли игрок ре-энтри/i)).toBeNull();
  });

  it("checks fresh re-entry state before confirming an elimination", async () => {
    let mainButtonClick: (() => void) | null = null;
    vi.mocked(window.Telegram!.WebApp!.MainButton.onClick).mockImplementation((callback) => {
      mainButtonClick = callback;
    });

    const fetchMock = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      if (String(input) === "/api/tma/players") {
        const firstLoad = fetchMock.mock.calls.filter(([url]) => String(url) === "/api/tma/players").length === 1;

        return Response.json({
          isBounty: false,
          maxReentries: 1,
          reentryAvailable: !firstLoad,
          reentryEnabled: !firstLoad,
          players: [{ id: "player-1", name: "Player 1", rebuys: 0, status: "active" }],
        });
      }

      if (String(input) === "/api/tma/eliminations" && init?.method === "POST") {
        return Response.json({ elimination: { id: "elim-1" } });
      }

      return Response.json({ ok: true });
    });
    vi.stubGlobal("fetch", fetchMock);

    render(<TMAEliminationsPage />);

    fireEvent.click(await screen.findByRole("button", { name: /player 1/i }));
    await screen.findByText(/всё верно/i);

    await waitFor(() => expect(mainButtonClick).toBeTypeOf("function"));
    await act(async () => {
      mainButtonClick?.();
    });

    await screen.findByText(/использует ли игрок ре-энтри/i);
    expect(fetchMock).not.toHaveBeenCalledWith(
      "/api/tma/eliminations",
      expect.objectContaining({ method: "POST" }),
    );
  });

  it("submits only once when confirmation is tapped twice", async () => {
    const postResolvers: Array<(response: Response) => void> = [];
    const fetchMock = vi.fn((input: RequestInfo | URL, init?: RequestInit) => {
      if (String(input) === "/api/tma/players") {
        return Promise.resolve(
          Response.json({
            isBounty: false,
            reentryAvailable: false,
            players: [{ id: "player-1", name: "Player 1", status: "active" }],
          }),
        );
      }

      if (String(input) === "/api/tma/eliminations" && init?.method === "POST") {
        return new Promise<Response>((resolve) => postResolvers.push(resolve));
      }

      return Promise.resolve(Response.json({ ok: true }));
    });
    vi.stubGlobal("fetch", fetchMock);

    render(<TMAEliminationsPage />);

    fireEvent.click(await screen.findByRole("button", { name: /player 1/i }));
    await screen.findByText(/всё верно/i);

    const confirmButton = screen.getByRole("button", { name: /подтвердить выбывание/i });
    fireEvent.click(confirmButton);
    fireEvent.click(confirmButton);

    await waitFor(() => {
      const posts = fetchMock.mock.calls.filter(
        ([input, init]) => String(input) === "/api/tma/eliminations" && init?.method === "POST",
      );
      expect(posts).toHaveLength(1);
      expect(String(posts[0][1]?.body)).toContain('"client_request_id":');
    });

    postResolvers[0]?.(Response.json({ elimination: { id: "elim-1" } }));
  });

  it("opens the confirmation step when Telegram haptics are unavailable", async () => {
    window.Telegram = {
      WebApp: {
        ...createTelegramWebApp(),
        HapticFeedback: undefined,
      } as unknown as TelegramWebApp,
    };
    vi.stubGlobal(
      "fetch",
      vi.fn(async (input: RequestInfo | URL) => {
        if (String(input) === "/api/tma/players") {
          return Response.json({
            isBounty: false,
            players: [{ id: "player-1", name: "Player 1", status: "active" }],
          });
        }

        return Response.json({ ok: true });
      }),
    );

    render(<TMAEliminationsPage />);

    fireEvent.click(await screen.findByRole("button", { name: /player 1/i }));

    await screen.findByText(/всё верно/i);
  });

  it("filters eliminations and bounty killers by selected table", async () => {
    const fetchMock = vi.fn(async (input: RequestInfo | URL) => {
      if (String(input) === "/api/tma/players") {
        return Response.json({
          isBounty: true,
          tablesCount: 2,
          players: [
            { id: "player-1", name: "Table 1 Out", table: 1, status: "active" },
            { id: "player-2", name: "Table 1 Killer", table: 1, status: "active" },
            { id: "player-3", name: "Table 2 Killer", table: 2, status: "active" },
          ],
        });
      }

      return Response.json({ ok: true });
    });
    vi.stubGlobal("fetch", fetchMock);

    render(<TMAEliminationsPage />);

    await screen.findByRole("button", { name: /table 1 out/i });
    expect(screen.getByRole("button", { name: /table 2 killer/i })).toBeTruthy();

    fireEvent.click(screen.getByRole("button", { name: "Стол 1" }));

    expect(screen.getByRole("button", { name: /table 1 out/i })).toBeTruthy();
    expect(screen.queryByRole("button", { name: /table 2 killer/i })).toBeNull();

    fireEvent.click(screen.getByRole("button", { name: /table 1 out/i }));
    await screen.findByText(/кто выбил/i);

    expect(screen.getByRole("button", { name: /table 1 killer/i })).toBeTruthy();
    expect(screen.queryByRole("button", { name: /table 2 killer/i })).toBeNull();
  });

  it("dealer revenge: skips the killer step for a regular knockout", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async (input: RequestInfo | URL) => {
        if (String(input) === "/api/tma/players") {
          return Response.json({
            isBounty: true,
            bountyType: "dealer",
            players: [
              { id: "player-1", name: "Regular Guy", status: "active" },
              { id: "player-2", name: "Дилер Вася", label: "дилер", status: "active" },
            ],
          });
        }

        return Response.json({ ok: true });
      }),
    );

    render(<TMAEliminationsPage />);

    fireEvent.click(await screen.findByRole("button", { name: /regular guy/i }));

    await screen.findByText(/всё верно/i);
    expect(screen.queryByText(/кто выбил/i)).toBeNull();
  });

  it("dealer revenge: asks for the killer when the eliminated player carries the dealer label", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async (input: RequestInfo | URL) => {
        if (String(input) === "/api/tma/players") {
          return Response.json({
            isBounty: true,
            bountyType: "dealer",
            players: [
              { id: "player-1", name: "Regular Guy", status: "active" },
              { id: "player-2", name: "Дилер Вася", label: "дилер", status: "active" },
            ],
          });
        }

        return Response.json({ ok: true });
      }),
    );

    render(<TMAEliminationsPage />);

    fireEvent.click(await screen.findByRole("button", { name: /дилер вася/i }));

    await screen.findByText(/кто выбил/i);
  });

  it("shows the Bounty special price instead of the ordinary award at confirmation", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => Response.json({
      isBounty: true, bountyType: "standard", ptsBountyPoints: 10,
      players: [
        { id: "a", name: "Target", specialBountyPoints: 50, status: "active", rebuys: 2 },
        { id: "b", name: "Killer", status: "active" },
      ],
    })));
    render(<TMAEliminationsPage />);
    fireEvent.click(await screen.findByRole("button", { name: /target.*50 PTS/i }));
    fireEvent.click(await screen.findByRole("button", { name: /killer/i }));
    expect(await screen.findByText("Bounty special")).toBeTruthy();
    expect(screen.getByText("+50 PTS")).toBeTruthy();
    expect(screen.queryByText("+10 PTS")).toBeNull();
  });

  it("wanted bounty: asks for the killer on a first-bullet knockout and shows the chip award", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async (input: RequestInfo | URL) => {
        if (String(input) === "/api/tma/players") {
          return Response.json({
            isBounty: true,
            bountyType: "wanted",
            ptsBountyPoints: 30,
            players: [
              { id: "player-1", name: "First Bullet", rebuys: 0, status: "active" },
              { id: "player-2", name: "Wanted Guy", rebuys: 2, status: "active" },
            ],
          });
        }

        return Response.json({ ok: true });
      }),
    );

    render(<TMAEliminationsPage />);

    fireEvent.click(await screen.findByRole("button", { name: /first bullet/i }));

    await screen.findByText(/кто выбил/i);
    fireEvent.click(screen.getByRole("button", { name: /wanted guy/i }));

    await screen.findByText(/всё верно/i);
    await screen.findByText(/\+2ББ в стек/i);
  });

  it("wanted bounty: asks for the killer when the eliminated player has re-entered", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async (input: RequestInfo | URL) => {
        if (String(input) === "/api/tma/players") {
          return Response.json({
            isBounty: true,
            bountyType: "wanted",
            players: [
              { id: "player-1", name: "First Bullet", rebuys: 0, status: "active" },
              { id: "player-2", name: "Wanted Guy", rebuys: 2, status: "active" },
            ],
          });
        }

        return Response.json({ ok: true });
      }),
    );

    render(<TMAEliminationsPage />);

    fireEvent.click(await screen.findByRole("button", { name: /wanted guy/i }));

    await screen.findByText(/кто выбил/i);
  });

  it("wanted bounty: still offers re-entry when the player passed the configured limit", async () => {
    let mainButtonClick: (() => void) | null = null;
    vi.mocked(window.Telegram!.WebApp!.MainButton.onClick).mockImplementation((callback) => {
      mainButtonClick = callback;
    });

    const fetchMock = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      if (String(input) === "/api/tma/players") {
        return Response.json({
          isBounty: true,
          bountyType: "wanted",
          maxReentries: 1,
          reentryAvailable: true,
          reentryEnabled: true,
          players: [
            { id: "player-1", name: "Wanted Out", rebuys: 3, status: "active" },
            { id: "player-2", name: "Killer Guy", rebuys: 0, status: "active" },
          ],
        });
      }

      if (String(input) === "/api/tma/eliminations" && init?.method === "POST") {
        return Response.json({ elimination: { id: "elim-1" } });
      }

      return Response.json({ ok: true });
    });
    vi.stubGlobal("fetch", fetchMock);

    render(<TMAEliminationsPage />);

    fireEvent.click(await screen.findByRole("button", { name: /wanted out/i }));
    await screen.findByText(/кто выбил/i);
    fireEvent.click(screen.getByRole("button", { name: /killer guy/i }));
    await screen.findByText(/всё верно/i);

    await waitFor(() => expect(mainButtonClick).toBeTypeOf("function"));
    await act(async () => {
      mainButtonClick?.();
    });

    await screen.findByText(/использует ли игрок ре-энтри/i);
  });

  it("wanted bounty: offers the double re-entry to a player who has not used one yet", async () => {
    let mainButtonClick: (() => void) | null = null;
    vi.mocked(window.Telegram!.WebApp!.MainButton.onClick).mockImplementation((callback) => {
      mainButtonClick = callback;
    });

    const fetchMock = vi.fn(async (input: RequestInfo | URL) => {
      if (String(input) === "/api/tma/players") {
        return Response.json({
          isBounty: true,
          bountyType: "wanted",
          reentryAvailable: true,
          reentryEnabled: true,
          doubleReentryAvailable: true,
          players: [
            { id: "player-1", name: "Wanted Out", rebuys: 1, doubleRebuys: 0, status: "active" },
            { id: "player-2", name: "Killer Guy", rebuys: 0, status: "active" },
          ],
        });
      }

      return Response.json({ ok: true });
    });
    vi.stubGlobal("fetch", fetchMock);

    render(<TMAEliminationsPage />);

    fireEvent.click(await screen.findByRole("button", { name: /wanted out/i }));
    await screen.findByText(/кто выбил/i);
    fireEvent.click(screen.getByRole("button", { name: /killer guy/i }));
    await screen.findByText(/всё верно/i);

    await waitFor(() => expect(mainButtonClick).toBeTypeOf("function"));
    await act(async () => {
      mainButtonClick?.();
    });

    await screen.findByText(/использует ли игрок ре-энтри/i);
    expect(screen.getByRole("button", { name: /двойной/i })).toBeTruthy();
  });

  it("wanted bounty: hides the double re-entry after the player already used one", async () => {
    let mainButtonClick: (() => void) | null = null;
    vi.mocked(window.Telegram!.WebApp!.MainButton.onClick).mockImplementation((callback) => {
      mainButtonClick = callback;
    });

    const fetchMock = vi.fn(async (input: RequestInfo | URL) => {
      if (String(input) === "/api/tma/players") {
        return Response.json({
          isBounty: true,
          bountyType: "wanted",
          reentryAvailable: true,
          reentryEnabled: true,
          doubleReentryAvailable: true,
          players: [
            { id: "player-1", name: "Wanted Out", rebuys: 2, doubleRebuys: 1, status: "active" },
            { id: "player-2", name: "Killer Guy", rebuys: 0, status: "active" },
          ],
        });
      }

      return Response.json({ ok: true });
    });
    vi.stubGlobal("fetch", fetchMock);

    render(<TMAEliminationsPage />);

    fireEvent.click(await screen.findByRole("button", { name: /wanted out/i }));
    await screen.findByText(/кто выбил/i);
    fireEvent.click(screen.getByRole("button", { name: /killer guy/i }));
    await screen.findByText(/всё верно/i);

    await waitFor(() => expect(mainButtonClick).toBeTypeOf("function"));
    await act(async () => {
      mainButtonClick?.();
    });

    await screen.findByText(/использует ли игрок ре-энтри/i);
    expect(screen.queryByRole("button", { name: /двойной/i })).toBeNull();
  });

  it("returns to the eliminations list when the wrong player was selected", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async (input: RequestInfo | URL) => {
        if (String(input) === "/api/tma/players") {
          return Response.json({
            isBounty: true,
            players: [
              { id: "player-1", name: "Wrong Player", status: "active" },
              { id: "player-2", name: "Right Player", status: "active" },
            ],
          });
        }

        return Response.json({ ok: true });
      }),
    );

    render(<TMAEliminationsPage />);

    fireEvent.click(await screen.findByRole("button", { name: /wrong player/i }));
    await screen.findByText(/кто выбил/i);

    fireEvent.click(screen.getByRole("button", { name: /назад к списку/i }));

    await screen.findByRole("button", { name: /right player/i });
    expect(screen.queryByText(/кто выбил/i)).toBeNull();
  });

  it("reloads the eliminations list when the desk's state changes, on the list step", async () => {
    vi.useFakeTimers();
    let players = [{ id: "player-1", name: "Eliminated Elsewhere", status: "active" }];
    const fetchMock = vi.fn(async (input: RequestInfo | URL) =>
      String(input) === "/api/tma/pulse" ? Response.json({ version: "v2" }) : Response.json({ players }),
    );
    vi.stubGlobal("fetch", fetchMock);

    render(<TMAEliminationsPage />);

    await act(async () => {
      await vi.advanceTimersByTimeAsync(0);
      await Promise.resolve();
    });
    expect(screen.getByRole("button", { name: /eliminated elsewhere/i })).toBeTruthy();

    players = [];
    await act(async () => {
      await vi.advanceTimersByTimeAsync(TMA_POLL_INTERVAL_MS);
    });

    expect(screen.queryByRole("button", { name: /eliminated elsewhere/i })).toBeNull();
    expect(fetchMock.mock.calls.map(([input]) => String(input))).toEqual([
      "/api/tma/players",
      "/api/tma/pulse",
      "/api/tma/players",
    ]);
  });

  // "Выбыл" on a player's card in the room opens this screen for that player, so the
  // desk does not look them up a second time.
  it("starts the knockout of the player the room's card sent over", async () => {
    window.history.replaceState(null, "", "/tma/eliminations?out=player-2");
    vi.stubGlobal(
      "fetch",
      vi.fn(async () =>
        Response.json({
          isBounty: true,
          players: [
            { id: "player-1", name: "Killer One", status: "active" },
            { id: "player-2", name: "Sent Over", status: "active" },
          ],
        }),
      ),
    );

    render(<TMAEliminationsPage />);

    await screen.findByText("Кто выбил?");
    expect(screen.getByText("Sent Over")).toBeTruthy();
    expect(screen.getByRole("button", { name: /killer one/i })).toBeTruthy();
    // The link is used up, so a reload does not start the same knockout again.
    expect(window.location.search).toBe("");
  });

  it("ignores a card link to a player who is already out", async () => {
    window.history.replaceState(null, "", "/tma/eliminations?out=player-2");
    vi.stubGlobal(
      "fetch",
      vi.fn(async () =>
        Response.json({
          isBounty: true,
          players: [
            { id: "player-1", name: "Still Playing", status: "active" },
            { id: "player-2", name: "Gone Already", status: "eliminated" },
          ],
        }),
      ),
    );

    render(<TMAEliminationsPage />);

    await screen.findByRole("button", { name: /still playing/i });
    expect(screen.queryByText("Кто выбил?")).toBeNull();
  });

  it("keeps the correct game shortcut after refused undo and ignores corrupt cached data", async () => {
    const game = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
    const original = window.location.href;
    window.history.replaceState(null, "", "/tma/eliminations?game=" + game);
    const tg = window.Telegram!.WebApp!;
    vi.mocked(tg.showConfirm).mockImplementation((_message, callback) => callback(true));
    localStorage.setItem("tma_last_elim", "legacy");
    localStorage.setItem("tma_last_elim:" + game, "one");
    localStorage.setItem("tma_last_elim_passes:" + game, "broken");
    const requests = vi.fn(async (url: RequestInfo | URL) =>
      String(url).endsWith("/players") ? Response.json({ players: [] })
        : Response.json({ error: "Игрок уже в другой игре" }, { status: 409 }));
    vi.stubGlobal("fetch", requests);
    try {
      render(<TMAEliminationsPage />);
      const button = await screen.findByRole("button", { name: /отменить последнее выбывание/i });
      fireEvent.click(button);
      await waitFor(() => expect(tg.showAlert).toHaveBeenCalledWith("Игрок уже в другой игре"));
      expect(requests).toHaveBeenCalledWith("/api/tma/eliminations/one/cancel", expect.any(Object));
      expect(localStorage.getItem("tma_last_elim:" + game)).toBe("one");
      expect(localStorage.getItem("tma_last_elim")).toBe("legacy");
      expect(tg.HapticFeedback.notificationOccurred).not.toHaveBeenCalledWith("success");
    } finally {
      window.history.replaceState(null, "", original);
      sessionStorage.removeItem("poker.desk.game");
      vi.unstubAllGlobals();
    }
  });

  it("asks to confirm undo with the eliminated player name", async () => {
    localStorage.setItem("tma_last_elim", "elim-1");
    const showConfirm = vi.mocked(window.Telegram!.WebApp!.showConfirm);
    vi.stubGlobal(
      "fetch",
      vi.fn(async (input: RequestInfo | URL) => {
        if (String(input) === "/api/tma/players") {
          return Response.json({
            players: [
              { id: "player-1", name: "Ace High", status: "eliminated" },
            ],
          });
        }

        return Response.json({ ok: true });
      }),
    );

    render(<TMAEliminationsPage />);

    fireEvent.click(await screen.findByRole("button", { name: /отменить последнее выбывание/i }));

    expect(showConfirm).toHaveBeenCalledWith(
      "Вы уверены, что хотите отменить выбивание игрока Ace High?",
      expect.any(Function),
    );
  });
});

describe("TMAEliminationsPage — Mystery Bounty Joker", () => {
  beforeEach(() => {
    window.Telegram = { WebApp: createTelegramWebApp() };
    localStorage.clear();
  });

  afterEach(() => {
    cleanup();
    vi.restoreAllMocks();
    delete window.Telegram;
  });

  /** Seats a victim and a killer, and walks the dealer to the prize deck. */
  async function openPrizeDeck(mysteryScreen = false) {
    let mainButtonClick: (() => void) | null = null;
    vi.mocked(window.Telegram!.WebApp!.MainButton.onClick).mockImplementation((callback) => {
      mainButtonClick = callback;
    });

    const fetchMock = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      if (String(input) === "/api/tma/players") {
        return Response.json({
          bountyType: "mystery",
          mysteryScreen,
          isBounty: true,
          reentryAvailable: false,
          players: [
            { id: "victim", name: "Жертва", status: "active" },
            { id: "killer", name: "Киллер", status: "active" },
          ],
        });
      }

      if (String(input) === "/api/tma/eliminations" && init?.method === "POST") {
        return Response.json({ elimination: { id: "elim-1", killers: mysteryScreen ? [{
          name: "Киллер", bountyChips: 0, screenCard: { kind: "other", label: "Худи", amount: 1 },
        }] : [] } });
      }

      return Response.json({ ok: true });
    });
    vi.stubGlobal("fetch", fetchMock);

    render(<TMAEliminationsPage />);

    fireEvent.click(await screen.findByRole("button", { name: /жертва/i }));
    fireEvent.click(await screen.findByRole("button", { name: /киллер/i }));

    return {
      fetchMock,
      submit: async () => {
        await waitFor(() => expect(mainButtonClick).toBeTypeOf("function"));
        await act(async () => {
          mainButtonClick?.();
        });
      },
    };
  }

  it("skips card entry, submits no manual prize and shows the returned prize on the desk", async () => {
    const { fetchMock, submit } = await openPrizeDeck(true);
    expect(screen.getByText(/на экране откроется карта/i)).toBeTruthy();
    expect(screen.queryByRole("button", { name: /джокер/i })).toBeNull();
    await submit();
    const call = fetchMock.mock.calls.find(([url]) => url === "/api/tma/eliminations");
    expect(JSON.parse(String(call?.[1]?.body))).toMatchObject({ mystery_screen: true, mystery_prizes: [] });
    expect(await screen.findByText(/Киллер · Худи/)).toBeTruthy();
  });

  it("asks the dealer to confirm before dealing a Joker", async () => {
    await openPrizeDeck();

    fireEvent.click(await screen.findByRole("button", { name: /джокер/i }));

    expect(screen.getByText(/на карте точно/i)).toBeTruthy();
    // Nothing is dealt until the dealer says so.
    expect(screen.queryByRole("button", { name: /большой блайнд/i })).toBeNull();
  });

  it("lets the dealer take the Joker back", async () => {
    await openPrizeDeck();

    fireEvent.click(await screen.findByRole("button", { name: /джокер/i }));
    fireEvent.click(screen.getByRole("button", { name: /нет, вернуться/i }));

    expect(screen.getByRole("button", { name: /большой блайнд/i })).toBeTruthy();
    expect(screen.queryByText(/приз 1 из 2/i)).toBeNull();
  });

  // The point of the card: one knockout, two prizes, sent as one Joker.
  it("collects two prizes and sends them as one Joker", async () => {
    const { fetchMock, submit } = await openPrizeDeck();

    fireEvent.click(await screen.findByRole("button", { name: /джокер/i }));
    fireEvent.click(screen.getByRole("button", { name: /да, джокер/i }));

    expect(screen.getByText(/приз 1 из 2/i)).toBeTruthy();

    fireEvent.click(screen.getByRole("button", { name: /большой блайнд/i }));
    fireEvent.click(screen.getByRole("button", { name: "2 ББ" }));

    // Back on the deck for the second half, and the first one is named.
    expect(screen.getByText(/приз 2 из 2/i)).toBeTruthy();
    expect(screen.getByText(/2 ББ в стек/)).toBeTruthy();
    // A Joker never draws another Joker.
    expect(screen.queryByRole("button", { name: /🃏 джокер/i })).toBeNull();

    fireEvent.click(screen.getByRole("button", { name: /рейтинговые очки/i }));
    fireEvent.click(screen.getByRole("button", { name: "40" }));

    await submit();

    const call = fetchMock.mock.calls.find(
      ([input, init]) => String(input) === "/api/tma/eliminations" && init?.method === "POST",
    );
    const body = JSON.parse(String(call?.[1]?.body));

    expect(body.mystery_prizes).toEqual([
      {
        killerId: "killer",
        prize: {
          kind: "joker",
          prizes: [
            { amount: 2, kind: "bigBlinds" },
            { amount: 40, kind: "points" },
          ],
        },
      },
    ]);
  });

  it("gives back one half of a Joker at a time", async () => {
    await openPrizeDeck();

    fireEvent.click(await screen.findByRole("button", { name: /джокер/i }));
    fireEvent.click(screen.getByRole("button", { name: /да, джокер/i }));
    fireEvent.click(screen.getByRole("button", { name: /рейтинговые очки/i }));
    fireEvent.click(screen.getByRole("button", { name: "20" }));

    expect(screen.getByText(/приз 2 из 2/i)).toBeTruthy();

    // One step back drops the card just dealt, and the Joker is still being dealt.
    fireEvent.click(screen.getByRole("button", { name: /назад/i }));
    expect(screen.getByText(/приз 1 из 2/i)).toBeTruthy();

    // Another leaves the Joker altogether.
    fireEvent.click(screen.getByRole("button", { name: /назад/i }));
    expect(screen.queryByText(/приз 1 из 2/i)).toBeNull();
    expect(screen.getByRole("button", { name: /🃏 джокер/i })).toBeTruthy();
  });
});
