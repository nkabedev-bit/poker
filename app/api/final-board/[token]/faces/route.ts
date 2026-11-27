import { NextResponse } from "next/server";
import { loadFinalistFaces } from "@/lib/final-board/faces";
import { loadFinalBoardByToken } from "@/lib/final-board/store";

/** The finalists' photos, hands and season places, for the grand final's screen. */
export async function GET(_: Request, { params }: { params: Promise<{ token: string }> }) {
  const { token } = await params;

  try {
    const record = await loadFinalBoardByToken(token);
    if (!record) return NextResponse.json({ error: "Табло не найдено" }, { status: 404 });

    const faces = await loadFinalistFaces(record.state.players.map((player) => player.name));
    return NextResponse.json({ faces }, { headers: { "Cache-Control": "no-store" } });
  } catch (error) {
    console.error("Finalists: faces unavailable", error);
    return NextResponse.json({ faces: {} }, { headers: { "Cache-Control": "no-store" } });
  }
}
