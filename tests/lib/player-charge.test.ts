import { describe, expect, it } from "vitest";
import { buildPlayerCharge } from "@/lib/finance/player-charge";

const prices = {
  addonPrice: 1250,
  buyIn: 1250,
  doubleRebuyPrice: 2000,
  duoBuyIn: 2000,
  rebuyPrice: 1250,
};

function player(overrides: Record<string, unknown> = {}) {
  return { addons: 0, doubleRebuys: 0, rebuys: 0, ...overrides };
}

describe("the 1+1 ticket", () => {
  // 2000 ₽ for the two of them, so the till sees two receipts of 1000 rather than one
  // paid entry and one free rider.
  it("charges each half of the pair half the price", () => {
    expect(buildPlayerCharge(player({ duoTicket: true }), prices).ticket).toEqual({
      count: 1,
      free: false,
      price: 1000,
      sum: 1000,
    });
  });

  it("still charges re-entries and add-ons in full", () => {
    const charge = buildPlayerCharge(player({ addons: 1, duoTicket: true, rebuys: 1 }), prices);

    expect(charge.total).toBe(1000 + 1250 + 1250);
  });

  // A freeroll is a game whose entry is priced at nothing, not a rule above the prices.
  it("costs nothing when the club prices the pair at nothing", () => {
    const charge = buildPlayerCharge(player({ duoTicket: true }), { ...prices, duoBuyIn: 0 });

    expect(charge.ticket).toMatchObject({ free: false, sum: 0 });
  });
});

// He plays on the house: every re-entry and add-on is still counted, none is charged.
describe("the venue's owner", () => {
  it("owes nothing for the seat, the re-entries, the doubles or the add-ons", () => {
    const charge = buildPlayerCharge(
      player({ addons: 1, doubleRebuys: 1, name: "Киберпсих", rebuys: 3 }),
      prices,
    );

    expect(charge).toEqual({
      addons: { count: 1, price: 0, sum: 0 },
      doubleReentries: { count: 1, price: 0, sum: 0 },
      reentries: { count: 2, price: 0, sum: 0 },
      ticket: { count: 1, free: false, price: 0, sum: 0 },
      tier: null,
      total: 0,
    });
  });

  it("is recognised whatever case and spaces his nickname was typed with", () => {
    expect(buildPlayerCharge(player({ name: "  КИБЕРПСИХ ", rebuys: 1 }), prices).total).toBe(0);
  });

  it("keeps an entry he came in on with a pass marked as a pass", () => {
    expect(buildPlayerCharge(player({ freePass: "regular", name: "Киберпсих" }), prices).ticket).toEqual({
      count: 0,
      free: true,
      price: 0,
      sum: 0,
    });
  });

  it("does not spread to a nickname that only looks like his", () => {
    expect(buildPlayerCharge(player({ name: "Киберпсих2", rebuys: 1 }), prices).total).toBe(1250 + 1250);
  });
});

describe("buildPlayerCharge", () => {
  it("waives one regular re-entry while counting it and charging for doubles and add-ons", () => {
    const granted = { freeReentry: true, entryPriceOverride: 0 };
    expect(buildPlayerCharge(player({ ...granted, rebuys: 1 }), prices).reentries)
      .toEqual({ count: 1, price: 0, sum: 0 });

    const doubleOnly = buildPlayerCharge(player({ ...granted, rebuys: 1, doubleRebuys: 1 }), prices);
    expect(doubleOnly.total).toBe(2000);

    const mixed = buildPlayerCharge(player({ ...granted, rebuys: 3, doubleRebuys: 1, addons: 1 }), prices);
    expect(mixed.reentries).toEqual({ count: 2, price: 1250, sum: 1250 });
    expect(mixed.total).toBe(1250 + 2000 + 1250);
  });

  it("applies a wheel discount only to the status-priced entry", () => {
    const charge = buildPlayerCharge(player({ entryDiscount: 50, statusGames: 10, rebuys: 1, addons: 1 }), prices);

    expect(charge.ticket.sum).toBe(500);
    expect(charge.reentries.sum).toBe(1250);
    expect(charge.addons.sum).toBe(1250);
  });

  it("keeps a free entry and the 1+1 price when a discount is present", () => {
    expect(buildPlayerCharge(player({ entryDiscount: 50, statusGames: 0 }), prices).ticket.sum).toBe(0);
    expect(buildPlayerCharge(player({ entryDiscount: 50, duoTicket: true }), prices).ticket.sum).toBe(1000);
  });

  it.each([false, true])("waives only the player's entry on a promotional ticket (duo: %s)", (duoTicket) => {
    const charge = buildPlayerCharge(
      player({ addons: 1, doubleRebuys: 1, duoTicket, entryWaived: true, rebuys: 2, statusGames: 2 }),
      prices,
    );

    expect(charge.ticket).toEqual({ count: 0, free: true, price: 0, sum: 0 });
    expect(charge.total).toBe(1250 + 2000 + 1250);
  });

  it("waives only the entry when the player has played zero games", () => {
    const charge = buildPlayerCharge(
      player({ addons: 1, doubleRebuys: 1, rebuys: 2, statusGames: 0 }),
      prices,
    );

    expect(charge.ticket).toEqual({ count: 0, free: true, price: 0, sum: 0 });
    expect(charge.total).toBe(1250 + 2000 + 1250);
    expect(buildPlayerCharge(player({ statusGames: 1 }), prices).ticket.sum).toBe(1250);
  });

  it("waives only the newcomer’s share on a pair ticket", () => {
    expect(buildPlayerCharge(player({ duoTicket: true, statusGames: 0 }), prices).ticket.sum).toBe(0);
    expect(buildPlayerCharge(player({ duoTicket: true, statusGames: 1 }), prices).ticket.sum).toBe(1000);
  });

  it("charges the ticket alone for a player who bought nothing else", () => {
    expect(buildPlayerCharge(player(), prices).total).toBe(1250);
  });

  it("prices a double re-entry apart from a single one", () => {
    // Three re-entries, one of them a double: two singles at 1250, one double at 2000.
    const charge = buildPlayerCharge(player({ doubleRebuys: 1, rebuys: 3 }), prices);

    expect(charge.reentries).toEqual({ count: 2, price: 1250, sum: 2500 });
    expect(charge.doubleReentries).toEqual({ count: 1, price: 2000, sum: 2000 });
    expect(charge.total).toBe(1250 + 2500 + 2000);
  });

  it("adds the add-ons a player took", () => {
    expect(buildPlayerCharge(player({ addons: 2 }), prices).total).toBe(1250 + 2500);
  });

  // A pass covers the seat and nothing else.
  it("gives the entry away on a free pass but still charges the re-entries", () => {
    const charge = buildPlayerCharge(
      player({ addons: 1, freePass: "regular", rebuys: 1 }),
      prices,
    );

    expect(charge.ticket).toMatchObject({ free: true, sum: 0 });
    expect(charge.total).toBe(1250 + 1250);
  });

  // A freeroll is an entry set to nothing, and nothing else about it is special.
  it("bills the ticket at the price the settings give it", () => {
    const freerollPrices = { ...prices, buyIn: 0 };

    expect(buildPlayerCharge(player(), freerollPrices).total).toBe(0);
    expect(buildPlayerCharge(player({ rebuys: 1 }), freerollPrices).total).toBe(1250);
  });

  // A pass is the one thing that still overrides the price.
  it("charges nothing to a player who came in on a pass", () => {
    const charge = buildPlayerCharge(player({ freePass: "regular" }), prices);

    expect(charge.ticket).toMatchObject({ free: true, sum: 0 });
  });

  it("survives a broken counter", () => {
    const charge = buildPlayerCharge(player({ addons: -2, doubleRebuys: 5, rebuys: 1 }), prices);

    expect(charge.addons.count).toBe(0);
    expect(charge.reentries.count).toBe(0);
  });
});

describe("the price by status", () => {
  const member = { statusGames: 10 };
  const core = { statusGames: 25 };
  const legend = { statusGames: 50 };

  it("charges the regular prices to a player without a status", () => {
    const charge = buildPlayerCharge(player({ addons: 1, rebuys: 1, statusGames: 9 }), prices);

    expect(charge.tier).toBeNull();
    expect(charge.total).toBe(1250 * 3);
  });

  it("charges a member 1000 for the entry and the price list for the rest", () => {
    const charge = buildPlayerCharge(player({ ...member, addons: 1, rebuys: 1 }), prices);

    expect(charge.tier).toBe("member");
    expect(charge.ticket).toEqual({ count: 1, free: false, price: 1000, sum: 1000 });
    expect(charge.reentries.price).toBe(1250);
    expect(charge.addons.price).toBe(1250);
    expect(charge.total).toBe(1000 + 1250 + 1250);
  });

  it("charges core 1000 for the entry and each re-entry, but not the add-on", () => {
    const charge = buildPlayerCharge(player({ ...core, addons: 1, rebuys: 2 }), prices);

    expect(charge.tier).toBe("core");
    expect(charge.reentries).toEqual({ count: 2, price: 1000, sum: 2000 });
    expect(charge.addons.price).toBe(1250);
    expect(charge.total).toBe(1000 + 2000 + 1250);
  });

  it("charges a legend 1000 for the entry, the re-entries and the add-on", () => {
    const charge = buildPlayerCharge(player({ ...legend, addons: 1, rebuys: 1 }), prices);

    expect(charge.tier).toBe("legend");
    expect(charge.total).toBe(1000 * 3);
  });

  // The club crowns a champion by label, whatever the count says.
  it("gives a champion everything a legend has", () => {
    const charge = buildPlayerCharge(
      player({ addons: 1, label: "champion", rebuys: 1, statusGames: 2 }),
      prices,
    );

    expect(charge.tier).toBe("champion");
    expect(charge.total).toBe(1000 * 3);
  });

  it("ignores a label that is not a status", () => {
    expect(buildPlayerCharge(player({ ...core, label: "дилер" }), prices).tier).toBe("core");
  });

  // Two bullets at once: never more than two status prices, and 2000 already is.
  it("caps a core player's double re-entry at two status prices", () => {
    const charge = buildPlayerCharge(player({ ...core, doubleRebuys: 1, rebuys: 1 }), {
      ...prices,
      doubleRebuyPrice: 2500,
    });

    expect(charge.doubleReentries).toEqual({ count: 1, price: 2000, sum: 2000 });
  });

  it("keeps a pass and a 1+1 as they are", () => {
    expect(buildPlayerCharge(player({ ...legend, freePass: "regular" }), prices).ticket).toMatchObject({
      free: true,
      sum: 0,
    });
    expect(
      buildPlayerCharge(player({ ...member, duoTicket: true }), { ...prices, duoBuyIn: 2400 }).ticket.price,
    ).toBe(1200);
  });

  it("keeps a freeroll's entry free and still takes the status off its re-entries", () => {
    const charge = buildPlayerCharge(player({ ...core, rebuys: 1 }), { ...prices, buyIn: 0 });

    expect(charge.ticket.sum).toBe(0);
    expect(charge.total).toBe(1000);
  });

  it("leaves the venue's owner on the house", () => {
    expect(buildPlayerCharge(player({ ...legend, name: "Киберпсих", rebuys: 1 }), prices).total).toBe(0);
  });
});
