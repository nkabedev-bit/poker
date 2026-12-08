// @vitest-environment jsdom

import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ClientLoginView } from "@/app/client/login/login-view";

describe("ClientLoginView", () => {
  const fetchMock = vi.fn();

  beforeEach(() => {
    vi.stubGlobal("fetch", fetchMock);
    window.history.replaceState({}, "", "/client/login");
  });

  afterEach(() => {
    cleanup();
    fetchMock.mockReset();
    vi.unstubAllGlobals();
  });

  it("shows password login button and opens bot deep link when visited directly", async () => {
    render(<ClientLoginView botUsername="majestic_bot" />);

    fireEvent.click(screen.getByRole("button", { name: /Войти по паролю из Telegram/i }));

    const link = screen.getByRole("link", { name: /Получить пароль в Telegram/i });
    expect(link.getAttribute("href")).toBe("https://t.me/majestic_bot?start=password");
    expect(screen.getByLabelText("Пароль из Telegram")).toBeTruthy();
  });

  it("automatically sends password to Telegram when opened with ?link= from mini-app", async () => {
    window.history.replaceState({}, "", "/client/login?link=signed-pass-token");
    fetchMock.mockResolvedValueOnce(
      new Response(JSON.stringify({ sent: true }), {
        status: 200,
        headers: { "Content-Type": "application/json" },
      }),
    );

    render(<ClientLoginView botUsername="majestic_bot" />);

    fireEvent.click(screen.getByRole("button", { name: /Войти по паролю из Telegram/i }));

    await waitFor(() => {
      expect(fetchMock).toHaveBeenCalledWith(
        "/api/auth/code/send",
        expect.objectContaining({
          method: "POST",
          body: JSON.stringify({ link: "signed-pass-token" }),
        }),
      );
    });

    expect(await screen.findByText(/Пароль отправлен вам в бота Telegram/i)).toBeTruthy();
  });

  it("submits normalized password to /api/auth/code and shows server error", async () => {
    fetchMock.mockResolvedValueOnce(
      new Response(JSON.stringify({ error: "Неверный пароль" }), {
        status: 401,
        headers: { "Content-Type": "application/json" },
      }),
    );

    render(<ClientLoginView botUsername={null} />);

    fireEvent.click(screen.getByRole("button", { name: /Войти по паролю из Telegram/i }));
    fireEvent.change(screen.getByLabelText("Пароль из Telegram"), {
      target: { value: "k7m3-p9wq" },
    });
    fireEvent.click(screen.getByRole("button", { name: /^Войти$/ }));

    await waitFor(() => {
      expect(fetchMock).toHaveBeenCalledWith(
        "/api/auth/code",
        expect.objectContaining({
          method: "POST",
          body: JSON.stringify({ code: "K7M3P9WQ" }),
        }),
      );
    });

    expect(await screen.findByText("Неверный пароль")).toBeTruthy();
  });
});
