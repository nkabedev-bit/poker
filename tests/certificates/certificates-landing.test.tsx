/**
 * @vitest-environment jsdom
 */
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";
import CertificatesPage from "@/app/certificates/page";
import {
  CERTIFICATE_GAME_PRICE_RUB,
  CERTIFICATE_TIERS,
  CLUB_TELEGRAM_ADMIN_URL,
  CLUB_VK_GROUP_URL,
  formatRub,
} from "@/lib/certificates/data";

describe("certificates landing page (/certificates)", () => {
  afterEach(() => {
    cleanup();
  });

  it("renders all three nominals (1, 3, 5 games) calculated from 1 250 ₽ per game", () => {
    expect(CERTIFICATE_GAME_PRICE_RUB).toBe(1250);
    expect(CERTIFICATE_TIERS.map((t) => [t.games, t.priceRub])).toEqual([
      [1, 1250],
      [3, 3750],
      [5, 6250],
    ]);

    render(<CertificatesPage />);

    for (const tier of CERTIFICATE_TIERS) {
      const button = screen.getByRole("button", { name: new RegExp(tier.gamesLabel) });
      expect(button.textContent).toContain(formatRub(tier.priceRub));
      fireEvent.click(button);
      expect(button.getAttribute("aria-pressed")).toBe("true");
    }
  });

  it("offers direct contact with no photo or extra checkout step", () => {
    render(<CertificatesPage />);
    expect(screen.queryByRole("img")).toBeNull();
    expect(screen.getByRole("link", { name: /ВК/ }).getAttribute("href")).toBe(CLUB_VK_GROUP_URL);
    expect(screen.queryByRole("dialog")).toBeNull();
  });

  it("updates the preview and Telegram order with the selected options", () => {
    render(<CertificatesPage />);
    const link = screen.getByRole("link", { name: /Telegram/ }) as HTMLAnchorElement;
    expect(link.href.startsWith(CLUB_TELEGRAM_ADMIN_URL + "?text=")).toBe(true);
    expect(decodeURIComponent(link.href)).toContain("1 игру");
    fireEvent.click(screen.getByRole("button", { name: /5 игр/ }));
    fireEvent.click(screen.getByText("Печатный"));
    fireEvent.change(screen.getByLabelText(/Имя получателя/), { target: { value: "Анне" } });
    expect(screen.getByText("Анне")).toBeTruthy();
    const text = decodeURIComponent(link.href);
    for (const part of ["Анне", "5 игр", formatRub(6250), "печатный"]) {
      expect(text).toContain(part);
    }
  });
});
