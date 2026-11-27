import { NextResponse } from "next/server";
import { finalBoardActionSchema } from "@/lib/final-board/actions";
import { isFinalBoardAdmin } from "@/lib/final-board/auth";
import { loadFinalBoard, updateFinalBoard } from "@/lib/final-board/store";

/** The grand final's control page: the board as it stands, and every press on it. */

const NO_STORE = { "Cache-Control": "no-store" };

function errorMessage(error: unknown) {
  return error instanceof Error ? error.message : "Не удалось прочитать табло";
}

export async function GET() {
  if (!(await isFinalBoardAdmin())) {
    return NextResponse.json({ error: "Войдите как организатор" }, { status: 401 });
  }

  try {
    return NextResponse.json(await loadFinalBoard(), { headers: NO_STORE });
  } catch (error) {
    return NextResponse.json({ error: errorMessage(error) }, { status: 500 });
  }
}

export async function POST(request: Request) {
  if (!(await isFinalBoardAdmin())) {
    return NextResponse.json({ error: "Войдите как организатор" }, { status: 401 });
  }

  const parsed = finalBoardActionSchema.safeParse(await request.json().catch(() => null));
  if (!parsed.success) {
    return NextResponse.json({ error: "Непонятная команда — обновите страницу" }, { status: 400 });
  }

  try {
    const update = await updateFinalBoard(parsed.data);
    if (!update.ok) return NextResponse.json({ error: update.error }, { status: update.status });

    return NextResponse.json(update.record, { headers: NO_STORE });
  } catch (error) {
    return NextResponse.json({ error: errorMessage(error) }, { status: 500 });
  }
}
