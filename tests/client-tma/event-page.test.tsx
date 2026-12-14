/**
 * @vitest-environment jsdom
 */
import { act, cleanup, render, screen } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import ClientEventPage from "@/app/client/events/[id]/page";

vi.mock("next/navigation", () => ({
  useParams: () => ({ id: "e1" }),
  useRouter: () => ({ back: vi.fn() }),
}));

vi.mock("@/app/client/layout", () => ({
  useClientTMA: () => ({ initData: "" }),
}));

afterEach(() => {
  cleanup();
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

it("reveals the signup list and ticket availability when registration opens on the same page", async () => {
  vi.useFakeTimers();
  vi.setSystemTime(new Date("2026-12-07T08:59:55.000Z"));
  const event = {
    id: "e1",
    title: "DEEP STACK",
    buyIn: 1000,
    featuresText: "",
    duoBuyIn: 2000,
    maxDuoTickets: 3,
    maxPlayers: 40,
    signupOpensAt: "2026-12-07T09:00:00.000Z",
    startsAt: "2026-12-08T16:00:00.000Z",
  };
  const players = [{ key: "p1", name: "Игрок", ticketType: "regular" }];
  vi.stubGlobal("fetch", vi.fn(async (url: string) =>
    Response.json(url.endsWith("/signups") ? { players, waitlist: [] } : { event, freeSeats: { regular: 32, duo: 3 } }),
  ));

  render(<ClientEventPage />);
  await act(() => vi.advanceTimersByTimeAsync(0));
  expect(screen.getByText(/Запись откроется/)).toBeTruthy();
  expect(screen.queryByRole("button", { name: /Кто идёт/ })).toBeNull();

  expect(screen.queryAllByText(/Обычных —|Осталось /)).toHaveLength(0);

  await act(() => vi.advanceTimersByTimeAsync(7000));
  expect(screen.getByText("Обычных — 32 свободно · 1+1 — 3")).toBeTruthy();
  expect(screen.getByText("Осталось 32")).toBeTruthy();
  expect(screen.getByText("Осталось 3")).toBeTruthy();
  expect(screen.getByRole("button", { name: /Кто идёт · 1/ })).toBeTruthy();
});
