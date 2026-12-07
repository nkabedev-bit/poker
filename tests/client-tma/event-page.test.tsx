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

it("reveals the existing signup list when registration opens on the same page", async () => {
  vi.useFakeTimers();
  vi.setSystemTime(new Date("2026-12-07T08:59:55.000Z"));
  const event = {
    id: "e1",
    title: "DEEP STACK",
    buyIn: 1000,
    featuresText: "",
    maxDuoTickets: null,
    maxPlayers: 25,
    signupOpensAt: "2026-12-07T09:00:00.000Z",
    startsAt: "2026-12-08T16:00:00.000Z",
  };
  const players = [{ key: "p1", name: "Игрок", ticketType: "regular" }];
  vi.stubGlobal("fetch", vi.fn(async (url: string) =>
    Response.json(url.endsWith("/signups") ? { players, waitlist: [] } : { event }),
  ));

  render(<ClientEventPage />);
  await act(() => vi.advanceTimersByTimeAsync(0));
  expect(screen.getByText(/Запись откроется/)).toBeTruthy();
  expect(screen.queryByRole("button", { name: /Кто идёт/ })).toBeNull();

  await act(() => vi.advanceTimersByTimeAsync(7000));
  expect(screen.getByRole("button", { name: /Кто идёт · 1/ })).toBeTruthy();
});
