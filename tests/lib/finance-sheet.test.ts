import { describe, expect, it } from "vitest";
import { buildFinanceSheetGrid, buildFinanceSheetRows, getFinancePrices } from "@/lib/google-sheets";
import { mergeTournamentExtras } from "@/lib/tournament-extras-shared";
import type { TournamentPlayer } from "@/lib/timer/types";

const prices = {
  addonPrice: 1250,
  buyIn: 1250,
  doubleRebuyPrice: 2000,
  duoBuyIn: 2000,
  rebuyPrice: 1250,
};

function player(
  registrationNumber: number,
  name: string,
  overrides: Partial<TournamentPlayer> = {},
): TournamentPlayer {
  return {
    addons: 0,
    bountyCount: 0,
    finishPlace: null,
    id: `player-${registrationNumber}`,
    name,
    rebuys: 0,
    registrationNumber,
    seat: null,
    stack: 20000,
    status: "active",
    table: 1,
    ...overrides,
  };
}

describe("finance sheet", () => {
  it("charges the ticket once and prices re-entries, doubles and addons apart", () => {
    const rows = buildFinanceSheetRows(
      [player(1, "Иван", { addons: 1, doubleRebuys: 1, rebuys: 3 })],
      prices,
    );

    // Ticket 1250 + two single re-entries 2500 + one double 2000 + one addon 1250.
    expect(rows[0]).toEqual([1, "Иван", 1250, 2, 2500, 1, 2000, 1, 1250, 7000, "Нет", "", ""]);
  });

  // A pass covers the seat, so the sheet must not ask for the ticket a second time.
  // A sign-up is not a ticket: somebody who never came has no number and owes nothing.
  it("leaves out a player who signed up and never got a number", () => {
    const rows = buildFinanceSheetRows(
      [
        player(1, "Пришёл"),
        { ...player(2, "Не пришёл"), registrationNumber: null, table: null },
      ],
      prices,
    );

    expect(rows.map((row) => row[1])).toEqual(["Пришёл", "ИТОГО"]);
    // The totals line counts only the players the evening saw.
    expect(rows[1]?.[10]).toBe("0 из 1");
  });

  it("writes an empty sheet when nobody out of those who signed up turned up", () => {
    const rows = buildFinanceSheetRows(
      [{ ...player(1, "Не пришёл"), registrationNumber: null, table: null }],
      prices,
    );

    expect(rows).toEqual([]);
  });

  it("writes no entry money for a player who came in on a free pass", () => {
    const rows = buildFinanceSheetRows(
      [player(3, "Проходка", { addons: 1, freePass: "regular", rebuys: 1 })],
      prices,
    );

    expect(rows[0]?.[2]).toBe("");
    expect(rows[0]?.[9]).toBe(2500);
  });

  // The seat of a freeroll is free, and the sheet lets it through at nothing while still
  // billing what was bought on top of it.
  it("bills a FREEROLL from the prices the settings carry", () => {
    const freerollPrices = { ...prices, buyIn: 0 };
    const rows = buildFinanceSheetRows(
      [player(1, "Обычный", { addons: 1, rebuys: 1 }), player(21, "Двадцать первый")],
      freerollPrices,
    );

    expect(rows[0]).toEqual([1, "Обычный", 0, 1, 1250, "", "", 1, 1250, 2500, "Нет", "", ""]);
    expect(rows[1]).toEqual([21, "Двадцать первый", 0, "", "", "", "", "", "", 0, "Нет", "", ""]);
  });

  it("sums every category in the totals row", () => {
    const rows = buildFinanceSheetRows(
      [
        player(1, "Иван", { rebuys: 1 }),
        player(2, "Пётр", { addons: 1, doubleRebuys: 1, rebuys: 1 }),
      ],
      prices,
    );
    const totals = rows.at(-1);

    expect(totals?.[1]).toBe("ИТОГО");
    // Two tickets, one single re-entry, one double, one addon.
    expect(totals?.[2]).toBe(2500);
    expect(totals?.[3]).toBe(1);
    expect(totals?.[4]).toBe(1250);
    expect(totals?.[5]).toBe(1);
    expect(totals?.[6]).toBe(2000);
    expect(totals?.[8]).toBe(1250);
    expect(totals?.[9]).toBe(7000);
  });

  // The venue's owner plays on the house: his purchases are counted, written out as 0
  // rather than left blank, and none of them reaches the money owed.
  it("writes the owner's purchases at 0 ₽ instead of leaving them blank", () => {
    const rows = buildFinanceSheetRows(
      [
        player(1, "Киберпсих", { addons: 1, doubleRebuys: 1, rebuys: 3 }),
        player(2, "Иван", { rebuys: 1 }),
      ],
      prices,
    );

    expect(rows[0]).toEqual([1, "Киберпсих", 0, 2, 0, 1, 0, 1, 0, 0, "Нет", "", ""]);
    // Only Иван's ticket and re-entry are owed.
    expect(rows.at(-1)?.[9]).toBe(2500);
  });

  it("sorts players by registration number and keeps the header row first", () => {
    const grid = buildFinanceSheetGrid([player(3, "Третий"), player(1, "Первый")], prices);

    expect(grid[0]?.[0]).toBe("№");
    expect(grid[1]?.[1]).toBe("Первый");
    expect(grid[2]?.[1]).toBe("Третий");
  });

  it("writes no rows at all for an empty roster", () => {
    expect(buildFinanceSheetRows([], prices)).toEqual([]);
  });

  it("reads the prices from the tournament settings", () => {
    const extras = mergeTournamentExtras({
      settings: {
        addonPrice: 1250,
        buyIn: 1250,
        doubleRebuyPrice: 2000,
        duoBuyIn: 2000,
        rebuyPrice: 1250,
      },
    });

    expect(getFinancePrices(extras.settings)).toEqual(prices);
  });

  it("treats a missing or negative price as zero instead of NaN", () => {
    expect(getFinancePrices({ buyIn: -100 })).toEqual({
      addonPrice: 0,
      buyIn: 0,
      doubleRebuyPrice: 0,
      duoBuyIn: 0,
      rebuyPrice: 0,
    });
  });
});

describe("who has settled up", () => {
  it("marks the players the admin ticked at the desk", () => {
    const rows = buildFinanceSheetRows(
      [player(1, "Оплатил", { paid: true }), player(2, "Должник")],
      prices,
    );

    expect(rows[0]?.[10]).toBe("Да");
    expect(rows[1]?.[10]).toBe("Нет");
  });

  it("writes the payment method only when paid and known", () => {
    const rows = buildFinanceSheetRows([
      player(1, "Перевод", { paid: true, paymentMethod: "transfer" }),
      player(2, "Карта", { paid: true, paymentMethod: "card" }),
      player(3, "Наличные", { paid: true, paymentMethod: "cash" }),
      player(4, "Старая отметка", { paid: true }),
      player(5, "Отмена", { paid: false, paymentMethod: "cash" }),
    ], prices);

    expect(rows.map((row) => row[12])).toEqual(["Перевод", "Карта", "Наличные", "", "", ""]);
  });

  it("counts them in the totals row", () => {
    const rows = buildFinanceSheetRows(
      [player(1, "Оплатил", { paid: true }), player(2, "Должник"), player(3, "Ещё", { paid: true })],
      prices,
    );

    expect(rows.at(-1)?.[10]).toBe("2 из 3");
  });
});

describe("finance sheet and the price by status", () => {
  it("writes what a player owes by their status, and the status", () => {
    const rows = buildFinanceSheetRows(
      [
        player(1, "Кор", { addons: 1, rebuys: 1, statusGames: 30 }),
        player(2, "Новичок", { statusGames: 3 }),
        player(3, "Чемпион", { label: "чемпион", statusGames: 1 }),
      ],
      prices,
    );

    // Core: entry 1000 + re-entry 1000 + add-on at the price list's 1250.
    expect(rows[0]).toEqual([1, "Кор", 1000, 1, 1000, "", "", 1, 1250, 3250, "Нет", "CORE", ""]);
    expect(rows[1]).toEqual([2, "Новичок", 1250, "", "", "", "", "", "", 1250, "Нет", "", ""]);
    expect(rows[2]?.slice(9, 12)).toEqual([1000, "Нет", "CHAMPION"]);
    // The totals add up what was actually charged.
    expect(rows[3]?.[9]).toBe(3250 + 1250 + 1000);
  });

  it("keeps «Оплатил» where the tabs written before the status column have it", () => {
    const [headers] = buildFinanceSheetGrid([], prices);

    expect(headers?.[10]).toBe("Оплатил");
    expect(headers?.[11]).toBe("Статус");
    expect(headers?.[12]).toBe("Способ оплаты");
  });
});
