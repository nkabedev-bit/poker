/** @vitest-environment jsdom */
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import PrizesPage from "@/app/tma/prizes/page";
import { MoreTabs } from "@/app/tma/more-tabs";

const desk = vi.hoisted(() => ({ initData: "test", canManagePrizes: true }));
vi.mock("@/app/tma/layout", () => ({ useTMA: () => desk }));
const wins = ["socks", "deck", "shirt", "hoodie"].map((prize) => ({
  id: prize, prize, created_at: "2026-12-07T20:00:00Z", player_name: "Ривер", issued_at: null,
}));

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  desk.canManagePrizes = true;
});

it("hides the prize tab from other admins", () => {
  desk.canManagePrizes = false;
  render(<MoreTabs current="bot" />);
  expect(screen.queryByText("Призы")).toBeNull();
});

it("shows pending first, then lets Mark uncheck a win inside the collapsed issued section", async () => {
  const fetcher = vi.fn().mockResolvedValueOnce(Response.json({ wins }))
    .mockResolvedValueOnce(Response.json({ issued_at: "2026-12-08T09:00:00Z" }))
    .mockResolvedValueOnce(Response.json({ issued_at: null }));
  vi.stubGlobal("fetch", fetcher);
  render(<PrizesPage />);
  await screen.findByText("К выдаче · 4");
  const boxes = screen.getAllByRole("checkbox");
  expect(boxes.map((box) => box.getAttribute("aria-label")?.split(" · ")[0])).toEqual([
    "Именная толстовка", "Клубная футболка", "Колода карт", "Клубные носки",
  ]);
  expect(boxes[0].getAttribute("aria-label")).toContain("23:00");
  fireEvent.click(boxes[0]);
  const summary = await screen.findByText("Выдано · 1");
  expect(summary.closest("details")?.open).toBe(false);
  expect(JSON.parse(fetcher.mock.calls[1][1].body)).toEqual({ id: "hoodie", issued: true });
  fireEvent.click(summary);
  fireEvent.click(screen.getByRole("checkbox", { checked: true }));
  await waitFor(() => expect(screen.getByText("К выдаче · 4")).toBeTruthy());
  expect(JSON.parse(fetcher.mock.calls[2][1].body)).toEqual({ id: "hoodie", issued: false });
});

it("keeps the previous state when the save fails", async () => {
  vi.stubGlobal("fetch", vi.fn().mockResolvedValueOnce(Response.json({ wins }))
    .mockResolvedValueOnce(new Response("", { status: 500 })));
  render(<PrizesPage />);
  fireEvent.click((await screen.findAllByRole("checkbox"))[0]);
  await screen.findByRole("alert");
  expect(screen.getByText("К выдаче · 4")).toBeTruthy();
});
