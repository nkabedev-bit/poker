/** @vitest-environment jsdom */
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import { YearReview } from "@/app/client/_components/year-review";

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

it.each(["", "signed-data"])("opens the account's stories on demand (%s)", async (initData) => {
  const request = vi.fn().mockResolvedValue(new Response(null, { status: 204 }));
  vi.stubGlobal("fetch", request);
  HTMLDialogElement.prototype.showModal = vi.fn();
  render(<YearReview initData={initData} />);
  const button = await screen.findByRole("button", { name: /итоги 2026/ });
  expect(request.mock.calls[0][1].credentials).toBe(initData ? "omit" : "same-origin");
  expect(screen.queryByTitle("Твой год за столом")).toBeNull();
  fireEvent.click(button);
  expect(screen.getByTitle("Твой год за столом").getAttribute("src")).toBe("/club-year-2026?edition=all");
  fireEvent(document.querySelector("dialog")!, new Event("close"));
  await waitFor(() => expect(screen.queryByTitle("Твой год за столом")).toBeNull());
});

it("does not offer an unavailable review", async () => {
  const request = vi.fn().mockResolvedValue(new Response(null, { status: 403 }));
  vi.stubGlobal("fetch", request);
  render(<YearReview initData="" />);
  await waitFor(() => expect(request).toHaveBeenCalledOnce());
  expect(screen.queryByRole("button")).toBeNull();
});
