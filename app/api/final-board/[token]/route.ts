import { NextResponse } from "next/server";
import { loadFinalBoardByToken } from "@/lib/final-board/store";

/** The grand final's screen: the board by its public token, without the token itself. */
export async function GET(_: Request, { params }: { params: Promise<{ token: string }> }) {
  const { token } = await params;

  try {
    const record = await loadFinalBoardByToken(token);
    if (!record) return NextResponse.json({ error: "Табло не найдено" }, { status: 404 });

    return NextResponse.json(
      { state: record.state, version: record.version },
      { headers: { "Cache-Control": "no-store" } },
    );
  } catch {
    return NextResponse.json({ error: "Не удалось прочитать табло" }, { status: 500 });
  }
}
