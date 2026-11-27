import { NextResponse } from "next/server";
import { isFinalBoardAdmin } from "@/lib/final-board/auth";
import { syncFinalBoardSheets } from "@/lib/final-board/sheets-sync";
import { loadFinalBoard } from "@/lib/final-board/store";

/**
 * Writes the final's two evening tabs now and says how it went: the control page's
 * button for when the room wants to see the tables brought up to date.
 */
export async function POST(request: Request) {
  if (!(await isFinalBoardAdmin(request))) {
    return NextResponse.json({ error: "Войдите как организатор" }, { status: 401 });
  }

  try {
    const { state } = await loadFinalBoard();
    return NextResponse.json(await syncFinalBoardSheets(state), {
      headers: { "Cache-Control": "no-store" },
    });
  } catch (error) {
    return NextResponse.json(
      { error: error instanceof Error ? error.message : "Не удалось записать таблицы" },
      { status: 500 },
    );
  }
}
