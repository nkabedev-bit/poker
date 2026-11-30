import { describe, expect, it } from "vitest";
import {
  applyStatusPrice,
  describeStatusPrices,
  getStatusBuyIn,
  STATUS_PRICE,
  statusCovers,
} from "@/lib/finance/status-prices";

const price = (value: number) => `${value.toLocaleString("ru-RU")} ₽`;

describe("what each status covers", () => {
  // The club's poster of December 2026, rung by rung.
  it("gives a member the entry, core the re-entries, legend and champion the add-on too", () => {
    expect(statusCovers("member", "entry")).toBe(true);
    expect(statusCovers("member", "reentry")).toBe(false);
    expect(statusCovers("core", "reentry")).toBe(true);
    expect(statusCovers("core", "addon")).toBe(false);
    expect(statusCovers("legend", "addon")).toBe(true);
    expect(statusCovers("champion", "addon")).toBe(true);
  });

  it("covers nothing without a status", () => {
    expect(statusCovers(null, "entry")).toBe(false);
    expect(statusCovers(undefined, "entry")).toBe(false);
  });
});

describe("applyStatusPrice", () => {
  it("brings a covered option down to the status price", () => {
    expect(STATUS_PRICE).toBe(1000);
    expect(applyStatusPrice(1250, "member", "entry")).toBe(1000);
    expect(applyStatusPrice(1250, "core", "reentry")).toBe(1000);
    expect(applyStatusPrice(1250, "legend", "addon")).toBe(1000);
  });

  it("leaves an option the status does not cover at its price", () => {
    expect(applyStatusPrice(1250, "member", "reentry")).toBe(1250);
    expect(applyStatusPrice(1250, "core", "addon")).toBe(1250);
    expect(applyStatusPrice(1250, null, "entry")).toBe(1250);
  });

  // A ceiling, not a discount: what is already cheaper stays as it is.
  it("never raises a price, so a freeroll's entry stays free", () => {
    expect(applyStatusPrice(0, "legend", "entry")).toBe(0);
    expect(applyStatusPrice(800, "core", "reentry")).toBe(800);
  });

  it("caps a double re-entry at two status prices", () => {
    expect(applyStatusPrice(2500, "core", "reentry", 2)).toBe(2000);
    expect(applyStatusPrice(2000, "core", "reentry", 2)).toBe(2000);
    expect(applyStatusPrice(2500, "member", "reentry", 2)).toBe(2500);
  });
});

describe("getStatusBuyIn", () => {
  it("gives the poster's entry at the status price", () => {
    expect(getStatusBuyIn(1250, "member")).toBe(1000);
  });

  it("says nothing when the status takes nothing off", () => {
    expect(getStatusBuyIn(1250, null)).toBeNull();
    expect(getStatusBuyIn(1000, "legend")).toBeNull();
    expect(getStatusBuyIn(0, "core")).toBeNull();
  });
});

describe("describeStatusPrices", () => {
  it("says what each status pays less for, in the poster's words", () => {
    expect(describeStatusPrices("member")).toBe(`вход — ${price(1000)}`);
    expect(describeStatusPrices("core")).toBe(`вход и ре-энтри — по ${price(1000)}`);
    expect(describeStatusPrices("legend")).toBe(`вход, ре-энтри и аддон — по ${price(1000)}`);
    expect(describeStatusPrices("champion")).toBe(describeStatusPrices("legend"));
  });
});
