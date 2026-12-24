/**
 * @vitest-environment jsdom
 */
import { cleanup, fireEvent, render, screen, within } from "@testing-library/react";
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
      const card = screen.getByTestId(`tier-card-${tier.games}`);
      expect(within(card).getByText(tier.gamesLabel)).toBeTruthy();
      expect(card.textContent).toContain(formatRub(tier.priceRub));
    }
  });

  it("opens the VK group vs Telegram choice modal when clicking Оплатить on any nominal", () => {
    render(<CertificatesPage />);

    expect(screen.queryByTestId("payment-choice-modal")).toBeNull();

    fireEvent.click(screen.getByTestId("pay-button-5"));

    const modal = screen.getByTestId("payment-choice-modal");
    expect(modal).toBeTruthy();

    const vkLink = within(modal).getByTestId("checkout-vk-link") as HTMLAnchorElement;
    const tgLink = within(modal).getByTestId("checkout-telegram-link") as HTMLAnchorElement;

    expect(vkLink.href).toBe(CLUB_VK_GROUP_URL);
    expect(tgLink.href.startsWith(`${CLUB_TELEGRAM_ADMIN_URL}?text=`)).toBe(true);
    expect(decodeURIComponent(tgLink.href)).toContain("5 игр");
    expect(decodeURIComponent(tgLink.href)).toContain(formatRub(6250));
  });

  it("updates live certificate preview and pre-filled Telegram order text with recipient name and nominal", () => {
    render(<CertificatesPage />);

    const input = screen.getByLabelText(/Примерьте имя на сертификате/i);
    fireEvent.change(input, { target: { value: "Дмитрию" } });

    expect(screen.getByText("Дмитрию")).toBeTruthy();

    fireEvent.click(screen.getByTestId("pay-button-1"));

    const modal = screen.getByTestId("payment-choice-modal");
    const tgLink = within(modal).getByTestId("checkout-telegram-link") as HTMLAnchorElement;
    const decoded = decodeURIComponent(tgLink.href);

    expect(decoded).toContain("1 игру");
    expect(decoded).toContain(formatRub(1250));
    expect(decoded).toContain("Имя получателя: Дмитрию");

    fireEvent.keyDown(window, { key: "Escape" });
    expect(screen.queryByTestId("payment-choice-modal")).toBeNull();
  });
});
