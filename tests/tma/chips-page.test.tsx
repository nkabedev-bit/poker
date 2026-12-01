/**
 * @vitest-environment jsdom
 */
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import TMAChipCountPage from "@/app/tma/chips/page";
import type { DeskChipCount } from "@/app/tma/chips/chip-count-data";

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

function seated(id: string, seat: number, stack: number) {
  return { id, name: id, seat, seatLabel: String(seat), stack };
}

const BREAK: DeskChipCount = {
  chipsInPlay: 660000,
  hidden: false,
  isBreak: true,
  levelIndex: 1,
  tables: [
    {
      countedAt: "2026-11-22T19:21:00.000Z",
      countedBy: "Саша",
      number: 1,
      players: [seated("Шерхан", 1, 52300), seated("Александр Великий", 3, 61200)],
    },
    { countedAt: null, countedBy: null, number: 2, players: [seated("Ice", 1, 71200), seated("Киса", 9, 26700)] },
  ],
};

function serve(count: DeskChipCount, answer: { body?: unknown; status?: number } = {}) {
  const fetchMock = vi.fn(async (_input: RequestInfo | URL, init?: RequestInit) =>
    init?.method === "POST" || init?.method === "PATCH"
      ? Response.json(answer.body ?? { ok: true }, { status: answer.status ?? 200 })
      : Response.json(count),
  );
  vi.stubGlobal("fetch", fetchMock);
  return fetchMock;
}

describe("TMAChipCountPage", () => {
  it("opens on the first table not yet counted, with the last stacks as a hint", async () => {
    serve(BREAK);
    render(<TMAChipCountPage />);

    expect(await screen.findByText("Стол 2", { selector: ".tma-card__head span" })).toBeTruthy();
    expect(screen.getByText(/в прошлый раз 71\s200/)).toBeTruthy();
    expect(screen.getByRole("button", { name: "Осталось внести: 2" })).toHaveProperty("disabled", true);
  });

  it("saves the whole table once every box is filled", async () => {
    const fetchMock = serve(BREAK);
    render(<TMAChipCountPage />);

    fireEvent.change(await screen.findByLabelText("Стек: Ice"), { target: { value: "102 600" } });
    fireEvent.change(screen.getByLabelText("Стек: Киса"), { target: { value: "14300" } });
    fireEvent.click(screen.getByRole("button", { name: "Сохранить стол 2" }));

    await waitFor(() =>
      expect(fetchMock).toHaveBeenCalledWith(
        "/api/tma/chip-count",
        expect.objectContaining({ body: JSON.stringify({ levelIndex: 1, stacks: { Ice: 102600, Киса: 14300 }, table: 2 }), method: "POST" }),
      ),
    );
    expect(await screen.findByText("Стол 2 сохранён")).toBeTruthy();
  });

  it("warns about a stack that looks like an extra zero", async () => {
    serve(BREAK);
    render(<TMAChipCountPage />);

    fireEvent.change(await screen.findByLabelText("Стек: Ice"), { target: { value: "712000" } });

    expect(screen.getByText("Проверьте: в 10 раз больше прошлого")).toBeTruthy();
  });

  it("says what the server refused", async () => {
    serve(BREAK, { body: { error: "Состав стола изменился — откройте стол заново" }, status: 409 });
    render(<TMAChipCountPage />);

    fireEvent.change(await screen.findByLabelText("Стек: Ice"), { target: { value: "1" } });
    fireEvent.change(screen.getByLabelText("Стек: Киса"), { target: { value: "1" } });
    fireEvent.click(screen.getByRole("button", { name: "Сохранить стол 2" }));

    expect((await screen.findByRole("alert")).textContent).toContain("Состав стола изменился");
  });

  it("checks the tables against the chips sold once all are counted", async () => {
    serve({
      ...BREAK,
      tables: BREAK.tables.map((table) => ({ ...table, countedAt: "2026-11-22T19:24:00.000Z", countedBy: "Ира" })),
    });
    render(<TMAChipCountPage />);

    expect(await screen.findByText(/Не хватает 448\s600 фишек/)).toBeTruthy();
  });

  it("waits for the break", async () => {
    serve({ ...BREAK, isBreak: false });
    render(<TMAChipCountPage />);

    expect(await screen.findByText(/Чип-каунт вносят на перерыве/)).toBeTruthy();
  });
});
