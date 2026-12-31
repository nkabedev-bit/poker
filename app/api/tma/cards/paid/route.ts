import { gameQuery } from "@/lib/games/scope";
import { after, NextResponse } from "next/server";
import * as googleSheets from "@/lib/google-sheets";
import { requireTmaAuth } from "@/lib/tma/require-auth";
import { loadTournamentExtras } from "@/lib/tournament-extras";
import { buildCardSession, normalizeCardCode } from "@/lib/cards/card-code";
import { readPaymentMethod } from "@/lib/finance/payment-method";
import { buildPlayerCharge, getFinancePrices } from "@/lib/finance/player-charge";
import { getSettlingPlayers } from "@/lib/timer/lifecycle";
import { setEveningDebtPaid } from "@/lib/debts/store";
import { updateTournamentFinancePayment } from "@/lib/finance/finances-store";
import {
  findEligiblePassPlayerIds,
  isTicketEligibleForPassAtPayment,
  PassAtPaymentConflictError,
  recordTournamentPlayerPassPayment,
  resolvePlayerPassAccountId,
  resolveTournamentPassEvent,
  type TournamentPassEvent,
} from "@/lib/free-entries/payment-pass";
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
  const spendPass = paid && body.spendPass === true;
  const paymentMethod = paid ? readPaymentMethod(body.paymentMethod) : null;

  if (
    typeof body.paid !== "boolean" ||
    (paid && !spendPass && !paymentMethod) ||
    (paid && spendPass && body.paymentMethod != null && !paymentMethod)
  ) {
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
  const refundPass = !paid && player.freePassAtPayment === true && player.freePass === "regular";

  let passEvent: TournamentPassEvent | null = null;
  const getPassEvent = async () => {
    if (!passEvent) {
      passEvent = await resolveTournamentPassEvent(auth.supabase, {
        sheetsSessionStartedAt: extras.settings.sheetsSessionStartedAt,
      });
    }
    return passEvent;
  };

  let updated: TournamentPlayer;

  if (spendPass) {
    const currentEvent = await getPassEvent();
    if (
      !isTicketEligibleForPassAtPayment(player, prices, {
        freePassExcluded: currentEvent.freePassExcluded,
      })
    ) {
      return NextResponse.json(
        {
          error: currentEvent.freePassExcluded
            ? "На эту игру нельзя списать бесплатную проходку"
            : "Для этого билета нельзя списать бесплатную проходку",
        },
        { status: 409 },
      );
    }

    const chargeAfterPass = buildPlayerCharge({ ...player, freePass: "regular" }, prices);
    if (chargeAfterPass.total > 0 && !paymentMethod) {
      return NextResponse.json({ error: "Выберите способ оплаты" }, { status: 400 });
    }

    const accountId = await resolvePlayerPassAccountId(auth.supabase, player);
    if (!accountId) {
      return NextResponse.json(
        { code: "no_free_pass", error: "У игрока нет аккаунта с бесплатной проходкой" },
        { status: 409 },
      );
    }

    try {
      updated = await recordTournamentPlayerPassPayment(auth.supabase, {
        accountId,
        eventId: currentEvent.eventId,
        paid: true,
        paymentMethod: chargeAfterPass.total > 0 ? paymentMethod : null,
        playerId: player.id,
        settling,
        spendPass: true,
        tournamentId: t.id,
      });
    } catch (error) {
      if (error instanceof PassAtPaymentConflictError) {
        return NextResponse.json(
          {
            code: error.code === "no_account" ? "no_free_pass" : error.code,
            error: error.message,
          },
          { status: 409 },
        );
      }
      if (error && typeof error === "object" && "code" in error && error.code === "P0002") {
        return NextResponse.json({ error: "Игрок не найден" }, { status: 404 });
      }
      console.error("Failed to record payment with free pass", error);
      return NextResponse.json(
        {
          error:
            error instanceof Error && error.message
              ? error.message
              : "Не удалось списать проходку и отметить оплату",
        },
        { status: 500 },
      );
    }
  } else if (refundPass) {
    const currentEvent = await getPassEvent();
    const accountId = await resolvePlayerPassAccountId(auth.supabase, player);

    try {
      updated = await recordTournamentPlayerPassPayment(auth.supabase, {
        accountId,
        eventId: currentEvent.eventId,
        paid: false,
        paymentMethod: null,
        playerId: player.id,
        refundPass: true,
        settling,
        tournamentId: t.id,
      });
    } catch (error) {
      if (error && typeof error === "object" && "code" in error && error.code === "P0002") {
        return NextResponse.json({ error: "Игрок не найден" }, { status: 404 });
      }
      console.error("Failed to refund free pass when undoing payment", error);
      return NextResponse.json(
        {
          error:
            error instanceof Error && error.message
              ? error.message
              : "Не удалось отменить оплату и вернуть проходку",
        },
        { status: 500 },
      );
    }
  } else {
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
          error:
            error.code === "PGRST202"
              ? "Миграция 20261202010300 не применена — отметка оплаты не сохраняется"
              : (error.message ?? "Не удалось отметить оплату"),
        },
        { status: 500 },
      );
    }

    updated = data as TournamentPlayer;
  }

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
        paymentMethod: updated.paymentMethod ?? null,
        paidAt: updated.paidAt ?? null,
        prices,
      });
    } catch (financeError) {
      console.error("Failed to update tournament finance payment", financeError);
    }
  }

  const passChanged = spendPass || refundPass;
  after(async () => {
    const tasks: Promise<unknown>[] = [
      Promise.resolve(googleSheets.syncFinanceSheetForTournament(auth.supabase, t.id)).catch(
        (sheetError) => {
          console.error("Non-critical finance sheet sync error after a payment:", sheetError);
        },
      ),
    ];
    if (passChanged && typeof googleSheets.syncFreeEntryBalanceSheet === "function") {
      tasks.push(
        Promise.resolve(googleSheets.syncFreeEntryBalanceSheet(auth.supabase)).catch(
          (balanceError) => {
            console.error(
              "Non-critical pass balance sheet sync error after a payment:",
              balanceError,
            );
          },
        ),
      );
    }
    await Promise.all(tasks);
  });

  const canSpendFreePass =
    !updated.paid && isTicketEligibleForPassAtPayment(updated, prices)
      ? await getPassEvent().then(async (currentEvent) =>
          (
            await findEligiblePassPlayerIds(auth.supabase, {
              eventId: currentEvent.eventId,
              freePassExcluded: currentEvent.freePassExcluded,
              players: [updated],
              prices,
            })
          ).has(updated.id),
        )
      : false;

  return NextResponse.json({
    session: buildCardSession(updated, player.cardCode ?? "", prices, { canSpendFreePass }),
  });
}
