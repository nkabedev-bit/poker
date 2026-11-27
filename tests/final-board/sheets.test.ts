import { describe, expect, it } from "vitest";
import { applyFinalBoardAction, type FinalBoardAction } from "@/lib/final-board/actions";
import { emptyFinalBoardState, type FinalBoardState } from "@/lib/final-board/state";
import {
  buildFinalEliminationGrid,
  buildFinalFinanceGrid,
  FINAL_ELIMINATION_HEADERS,
  FINAL_FINANCE_HEADERS,
  finalSheetName,
} from "@/lib/final-board/sheets";
import { parseGameSheetDate } from "@/lib/sheets-import/parse-sheets";

// 28 November, 18:00 in Moscow.
const T0 = new Date("2026-11-28T15:00:00.000Z");
const at = (minutes: number) => new Date(T0.getTime() + minutes * 60_000);

function apply(state: FinalBoardState, action: FinalBoardAction, now = T0) {
  const result = applyFinalBoardAction(state, action, now);
  if (!result.ok) throw new Error(result.error);
  return result.state;
}

const board = () =>
  apply(emptyFinalBoardState(), {
    addonPrice: 1000,
    addonStack: 20_000,
    levelsText: "100/200 20",
    playersText: "Seller\nGal\nChura",
    startingStack: 30_000,
    title: "",
    type: "setup",
  });

describe("finalSheetName", () => {
  it("names the tab by the evening's start in Moscow, apart from the side event's", () => {
    const started = apply(board(), { type: "start" }, new Date("2026-11-28T20:59:00.000Z"));

    expect(finalSheetName(started, new Date("2026-11-29T01:00:00.000Z"))).toBe("28/11 Гранд финал");
    expect(finalSheetName(board(), T0)).toBe("28/11 Гранд финал");
  });

  it("is never read as a game by the results import", () => {
    expect(parseGameSheetDate(finalSheetName(board(), T0), 2026)).toBeNull();
  });
});

describe("buildFinalEliminationGrid", () => {
  it("lists the knockouts in order beside the standings, champion first", () => {
    let state = apply(board(), { playerId: "seller", taken: true, type: "addon" });
    state = apply(state, { knockedOutBy: "gal", playerId: "chura", type: "eliminate" }, at(30));
    state = apply(state, { knockedOutBy: "gal", playerId: "seller", type: "eliminate" }, at(75));

    expect(buildFinalEliminationGrid(state)).toEqual([
      FINAL_ELIMINATION_HEADERS,
      ["Chura", "Gal", "18:30", 3, "", 1, "Gal", 2, ""],
      ["Seller", "Gal", "19:15", 2, "", 2, "Seller", 0, "Да"],
      ["", "", "", "", "", 3, "Chura", 0, ""],
    ]);
  });
});

describe("buildFinalFinanceGrid", () => {
  it("charges only the addons, with the desk's ticks and the totals", () => {
    let state = apply(board(), { playerId: "seller", taken: true, type: "addon" });
    state = apply(state, { playerId: "gal", taken: true, type: "addon" });
    state = apply(state, { paid: true, playerId: "gal", type: "paid" });

    expect(buildFinalFinanceGrid(state)).toEqual([
      FINAL_FINANCE_HEADERS,
      [1, "Seller", "", "", "", "", "", 1, 1000, 1000, "Нет"],
      [2, "Gal", "", "", "", "", "", 1, 1000, 1000, "Да"],
      [3, "Chura", "", "", "", "", "", "", "", 0, "—"],
      ["", "ИТОГО", 0, 0, 0, 0, 0, 2, 2000, 2000, "1 из 2"],
    ]);
  });

  it("is just the headers before the roster is in", () => {
    expect(buildFinalFinanceGrid(emptyFinalBoardState())).toEqual([FINAL_FINANCE_HEADERS]);
  });
});
