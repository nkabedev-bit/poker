import { after, NextResponse } from "next/server";
import { finalBoardActionSchema, type FinalBoardAction } from "@/lib/final-board/actions";
import { isFinalBoardAdmin } from "@/lib/final-board/auth";
import { syncFinalBoardSheets } from "@/lib/final-board/sheets-sync";
import { loadFinalBoard, updateFinalBoard } from "@/lib/final-board/store";

/** The grand final's control page: the board as it stands, and every press on it. */

const NO_STORE = { "Cache-Control": "no-store" };

/**
 * The presses that change what the evening's tabs hold. The clock's own presses do not:
 * the tabs list players, knockouts and money, never the level.
 */
const SHEET_ACTIONS: ReadonlySet<FinalBoardAction["type"]> = new Set([
  "addon",
  "eliminate",
  "paid",
  "reset",
  "setup",
  "start",
  "undo-elimination",
]);

function errorMessage(error: unknown) {
  return error instanceof Error ? error.message : "Не удалось прочитать табло";
}

export async function GET(request: Request) {
  if (!(await isFinalBoardAdmin(request))) {
    return NextResponse.json({ error: "Войдите как организатор" }, { status: 401 });
  }

  try {
    return NextResponse.json(await loadFinalBoard(), { headers: NO_STORE });
  } catch (error) {
    return NextResponse.json({ error: errorMessage(error) }, { status: 500 });
  }
}

export async function POST(request: Request) {
  if (!(await isFinalBoardAdmin(request))) {
    return NextResponse.json({ error: "Войдите как организатор" }, { status: 401 });
  }

  const parsed = finalBoardActionSchema.safeParse(await request.json().catch(() => null));
  if (!parsed.success) {
    return NextResponse.json({ error: "Непонятная команда — обновите страницу" }, { status: 400 });
  }

  try {
    const update = await updateFinalBoard(parsed.data);
    if (!update.ok) return NextResponse.json({ error: update.error }, { status: update.status });

    // After the answer: the sheets take a second or two, and the desk should not wait.
    // The board is read again first, so of two quick presses the tabs end on the later.
    if (SHEET_ACTIONS.has(parsed.data.type)) {
      after(async () => {
        try {
          await syncFinalBoardSheets((await loadFinalBoard()).state);
        } catch (error) {
          console.error("Final board: sheets sync failed", error);
        }
      });
    }

    return NextResponse.json(update.record, { headers: NO_STORE });
  } catch (error) {
    return NextResponse.json({ error: errorMessage(error) }, { status: 500 });
  }
}
