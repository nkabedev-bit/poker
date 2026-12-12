import { gameQuery } from "@/lib/games/scope";
import { NextResponse } from "next/server";
import { requireTmaAuth } from "@/lib/tma/require-auth";
import { listActiveTables } from "@/lib/tables/table-break";
import { loadTournamentExtras } from "@/lib/tournament-extras";
import { tryStartShotoutFinal } from "@/lib/tma/shotout";

export const dynamic = "force-dynamic";

export async function GET(request: Request) {
  const auth = await requireTmaAuth(request);
  if (auth.error) return auth.error;

  const { data: t } = await gameQuery(auth.supabase, "id")
    .single();

  if (!t) return NextResponse.json({ error: "No tournament" }, { status: 404 });

  const { data: timerState } = await auth.supabase
    .from("timer_state")
    .select("*")
    .eq("tournament_id", t.id)
    .single();

  const { searchParams } = new URL(request.url);
  if (searchParams.get("scope") === "control") {
    // The control screen also owns the draw, so it needs to know whether one is on the
    // big screen right now.
    let extras = await loadTournamentExtras(t.id, auth.supabase);
    let controlTimer = timerState;
    const shotout = extras.settings.tournamentFormat === "shotout";
    if (shotout && !extras.shotoutFinalStartedAt && await tryStartShotoutFinal(auth.supabase, { tournamentId: t.id })) {
      const { data } = await auth.supabase.from("timer_state").select("*").eq("tournament_id", t.id).single();
      controlTimer = data ?? timerState;
      extras = await loadTournamentExtras(t.id, auth.supabase);
    }

    return NextResponse.json({
      // The tables the desk may choose to break up when it calls the merge.
      activeTables: shotout ? [] : listActiveTables(extras.players),
      shotoutStage: shotout ? (extras.shotoutFinalStartedAt ? "final" : "qualifying") : undefined,
      raffle: extras.raffle,
      raffleHistory: extras.raffleHistory,
      tableMerge: extras.tableMerge,
      timerState: controlTimer,
    });
  }

  const { data: blindLevels } = await auth.supabase
    .from("blind_levels")
    .select("*")
    .eq("tournament_id", t.id)
    .order("level_order");

  return NextResponse.json({ timerState, blindLevels });
}
