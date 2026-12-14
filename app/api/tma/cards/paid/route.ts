import { gameQuery } from "@/lib/games/scope";
import { after, NextResponse } from "next/server";
import { syncFinanceSheetForTournament } from "@/lib/google-sheets";
import { requireTmaAuth } from "@/lib/tma/require-auth";
import { loadTournamentExtras } from "@/lib/tournament-extras";
import { buildCardSession, normalizeCardCode } from "@/lib/cards/card-code";
import { readPaymentMethod } from "@/lib/finance/payment-method";
import { getFinancePrices } from "@/lib/finance/player-charge";
import { getSettlingPlayers } from "@/lib/timer/lifecycle";
import { setEveningDebtPaid } from "@/lib/debts/store";
import { updateTournamentFinancePayment } from "@/lib/finance/finances-store";
import type { TournamentPlayer } from "@/lib/timer/types";

export const dynamic = "force-dynamic";

/**
 * Marks a player as paid, or takes the mark back. Payment happens at the break that
 * closes re-entries and add-ons, so the bill cannot grow afterwards.
 */
export async function POST(request: Request) {
  const auth = await requireTmaAuth(request, { floorOnly: true });
  if (auth.error) return auth.error;

  const { data: t } = await gameQuery(auth.supabase, "id").single();
  if (!t) return NextResponse.json({ error: "No tournament" }, { status: 404 });

  const body = (await request.json().catch(() => null)) ?? {};
  const cardCode = normalizeCardCode(body.cardCode);
  const playerId = String(body.playerId ?? "");
  const paid = body.paid === true;
  const paymentMethod = paid ? readPaymentMethod(body.paymentMethod) : null;

  if (typeof body.paid !== "boolean" || (paid && !paymentMethod)) {
    return NextResponse.json({ error: "Выберите способ оплаты" }, { status: 400 });
  }

  if (!cardCode && !playerId) {
    return NextResponse.json({ error: "Не выбран игрок" }, { status: 400 });
  }

  const extras = await loadTournamentExtras(t.id, auth.supabase);
  // The room may already be empty: the evening finished and the desk is working from
  // the copy it was left.
  const roster = getSettlingPlayers(extras);
  // Prefer the selected player because a card may be reassigned while the dialog is open.
  const player = playerId
    ? roster.find((item) => item.id === playerId)
    : roster.find((item) => item.cardCode === cardCode);

  if (!player) {
    return NextResponse.json(
      { error: playerId ? "Игрок не найден" : "Карта ни за кем не закреплена" },
      { status: 404 },
    );
  }

  const prices = getFinancePrices(extras.settings);

  const settling = extras.players.length === 0 && Boolean(extras.settling);
  const { data, error } = await auth.supabase.rpc("record_tournament_player_payment", {
    p_tournament_id: t.id,
    p_player_id: player.id,
    p_paid: paid,
    p_payment_method: paymentMethod,
    p_settling: settling,
  });

  if (error) {
    console.error("Failed to mark a payment", error);

    if (error.code === "P0002") {
      return NextResponse.json({ error: "Игрок не найден" }, { status: 404 });
    }

    return NextResponse.json(
      {
        error: error.code === "PGRST202"
          ? "Миграция 20261202010300 не применена — отметка оплаты не сохраняется"
          : (error.message ?? "Не удалось отметить оплату"),
      },
      { status: 500 },
    );
  }

  const updated = data as TournamentPlayer;
  // After the finish, marking or unmarking a player also updates the evening's debt.
  const gameStartedAt = extras.settings.sheetsSessionStartedAt;
  if (settling && gameStartedAt) {
    try {
      await setEveningDebtPaid({
        gameStartedAt,
        paid,
        player: updated,
        prices,
        supabase: auth.supabase,
        tournamentId: t.id,
      });
    } catch (debtError) {
      console.error("Failed to settle the evening's debt", debtError);
    }
    try {
      await updateTournamentFinancePayment({
        supabase: auth.supabase,
        gameStartedAt,
        player: updated,
        paid,
        paymentMethod,
        paidAt: updated.paidAt ?? null,
      });
    } catch (financeError) {
      console.error("Failed to update tournament finance payment", financeError);
    }
  }

  after(async () => {
    try {
      await syncFinanceSheetForTournament(auth.supabase, t.id);
    } catch (sheetError) {
      console.error("Non-critical finance sheet sync error after a payment:", sheetError);
    }
  });

  return NextResponse.json({
    session: buildCardSession(updated, player.cardCode ?? "", prices),
  });
}
