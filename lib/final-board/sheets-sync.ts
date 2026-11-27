import "server-only";

import { writeWholeSheetTab, type SheetBook } from "@/lib/google-sheets";
import type { FinalBoardState } from "@/lib/final-board/state";
import {
  buildFinalEliminationGrid,
  buildFinalFinanceGrid,
  finalSheetName,
} from "@/lib/final-board/sheets";

export type FinalSheetsResult = {
  /** What went wrong per spreadsheet, for the control page to show. */
  errors: string[];
  sheetName: string;
  /** The spreadsheets written; one that is not configured is simply left out. */
  written: SheetBook[];
};

const BOOK_TITLES: Record<SheetBook, string> = {
  eliminations: "Покер вылеты",
  finance: "Покер финансы",
};

/**
 * Writes the final's two evening tabs from the board as it stands. Each spreadsheet is
 * written on its own, so a problem with one never keeps the other from being written,
 * and nothing here ever fails the press that asked for it.
 */
export async function syncFinalBoardSheets(state: FinalBoardState): Promise<FinalSheetsResult> {
  const sheetName = finalSheetName(state);
  const result: FinalSheetsResult = { errors: [], sheetName, written: [] };

  const grids: Array<[SheetBook, (string | number)[][]]> = [
    ["eliminations", buildFinalEliminationGrid(state)],
    ["finance", buildFinalFinanceGrid(state)],
  ];

  for (const [book, grid] of grids) {
    try {
      if (await writeWholeSheetTab(book, sheetName, grid)) result.written.push(book);
    } catch (error) {
      console.error(`Final board: ${BOOK_TITLES[book]} sync failed`, error);
      result.errors.push(
        `${BOOK_TITLES[book]}: ${error instanceof Error ? error.message : "не удалось записать"}`,
      );
    }
  }

  return result;
}
