import { gameQuery } from "@/lib/games/scope";
import { NextResponse } from "next/server";
import { requireTmaAuth } from "@/lib/tma/require-auth";
import { loadTournamentExtras } from "@/lib/tournament-extras";
import {
  buildCardSession,
  type CardSession,
  normalizeCardCode,
} from "@/lib/cards/card-code";
import { getFinancePrices } from "@/lib/finance/player-charge";
import {
  findEligiblePassPlayerIds,
  isTicketEligibleForPassAtPayment,
  resolveTournamentPassEvent,
} from "@/lib/free-entries/payment-pass";
import {
  buildNumbersExhaustedMessage,
  ensureRegistrationNumber,
  isRegistrationNumbersExhaustedError,
} from "@/lib/tournament-player-registration";
import { getSettlingPlayers } from "@/lib/timer/lifecycle";
import { isSeatAtTable, nameSeat, readTableFormats } from "@/lib/tables/seating";

export const dynamic = "force-dynamic";

/** A payment without a time sorts as the oldest one. */
function paidAtTime(card: CardSession) {
  return card.paidAt ? Date.parse(card.paidAt) : 0;
}

/**
 * The order the desk works the list down. Whoever busted is already reaching for their
 * coat and has to be caught before they walk out, so they come first; the ones who have
 * settled sink to the bottom, still on screen to be corrected but out of the way.
 *
 * Among the settled the latest payment leads: the player the admin has just ticked lands
 * right under those who still owe instead of somewhere in the middle of the block.
 */
function compareSettlingCards(a: CardSession, b: CardSession) {
  if (a.paid !== b.paid) return a.paid ? 1 : -1;
  if (!a.paid && a.eliminated !== b.eliminated) return a.eliminated ? -1 : 1;
  if (a.paid) {
    const byPayment = paidAtTime(b) - paidAtTime(a);
    if (byPayment !== 0) return byPayment;
  }

  return (a.registrationNumber ?? 0) - (b.registrationNumber ?? 0);
}

/** Reads the card: who holds it tonight and what they took. */
export async function GET(request: Request) {
  const auth = await requireTmaAuth(request, { floorOnly: true });
  if (auth.error) return auth.error;

  const { data: t } = await gameQuery(auth.supabase, "id").single();
  if (!t) return NextResponse.json({ error: "No tournament" }, { status: 404 });

  const extras = await loadTournamentExtras(t.id, auth.supabase);
  const prices = getFinancePrices(extras.settings);
  // Tournaments saved before the setting existed were played with cards.
  const cardsEnabled = extras.settings.cardsEnabled !== false;

  const cardCode = normalizeCardCode(new URL(request.url).searchParams.get("code"));

  // Without a code the screen is asking for the evening as a whole: every card that is
  // out, so the desk can see who still owes money.
  if (!cardCode) {
    const visible = getSettlingPlayers(extras)
      // Everybody the desk had business with tonight. A player who busted an hour ago
      // owes for their re-entries just the same, and one who has already settled stays
      // on the list too: dropping them meant a tick pressed by mistake erased the
      // player from the app for good, with no card left to scan to get back to them.
      .filter((item) => (cardsEnabled ? Boolean(item.cardCode) : Boolean(item.table)));

    const eligiblePassIds = visible.some((item) => isTicketEligibleForPassAtPayment(item, prices))
      ? await resolveTournamentPassEvent(auth.supabase, {
          sheetsSessionStartedAt: extras.settings.sheetsSessionStartedAt,
        }).then((passEvent) =>
          findEligiblePassPlayerIds(auth.supabase, {
            eventId: passEvent.eventId,
            freePassExcluded: passEvent.freePassExcluded,
            players: visible,
            prices,
          }),
        )
      : new Set<string>();

    return NextResponse.json({
      cardsEnabled,
      issued: visible
        .map((item) =>
          buildCardSession(item, String(item.cardCode ?? ""), prices, {
            canSpendFreePass: eligiblePassIds.has(item.id),
          }),
        )
        .sort(compareSettlingCards),
    });
  }

  const player = getSettlingPlayers(extras).find((item) => item.cardCode === cardCode);

  if (!player) {
    return NextResponse.json({ cardCode, session: null });
  }

  const canSpendFreePass = isTicketEligibleForPassAtPayment(player, prices)
    ? await resolveTournamentPassEvent(auth.supabase, {
        sheetsSessionStartedAt: extras.settings.sheetsSessionStartedAt,
      }).then(async (passEvent) =>
        (
          await findEligiblePassPlayerIds(auth.supabase, {
            eventId: passEvent.eventId,
            freePassExcluded: passEvent.freePassExcluded,
            players: [player],
            prices,
          })
        ).has(player.id),
      )
    : false;

  return NextResponse.json({
    cardCode,
    session: buildCardSession(player, cardCode, prices, { canSpendFreePass }),
  });
}

/** Hands a card to a player for the evening. */
export async function POST(request: Request) {
  const auth = await requireTmaAuth(request, { floorOnly: true });
  if (auth.error) return auth.error;

  const { data: t } = await gameQuery(auth.supabase, "id").single();
  if (!t) return NextResponse.json({ error: "No tournament" }, { status: 404 });

  const extras = await loadTournamentExtras(t.id, auth.supabase);
  const cardsEnabled = extras.settings.cardsEnabled !== false;
  const body = await request.json().catch(() => ({}));
  const cardCode = normalizeCardCode(body.cardCode);
  const playerId = String(body.playerId ?? "");
  const tableNumber = Number(body.table);
  const seatNumber = Number(body.seat);

  // On an evening played without cards there is no code to ask for: the chair is the
  // whole of what is being handed over.
  if (cardsEnabled && !cardCode) {
    return NextResponse.json({ error: "Пустой код карты" }, { status: 400 });
  }
  if (!playerId) return NextResponse.json({ error: "Не выбран игрок" }, { status: 400 });

  // Handing over a card is also when the player is told where to sit, so the chair
  // travels with it — a walk-in added by hand has a table but no seat of their own.
  if (Number.isInteger(tableNumber) && Number.isInteger(seatNumber)) {
    const formats = readTableFormats(
      extras.settings.maxPlayersPerTable,
      extras.tableFormats,
      extras.settings.tablesCount,
    );
    // The plan on the desk's screen may be a moment old, and a chair taken away since is
    // not one to sit anybody in.
    if (!isSeatAtTable(formats, tableNumber, seatNumber)) {
      return NextResponse.json({ error: "Выберите место за столом" }, { status: 400 });
    }

    const { error: seatError } = await auth.supabase.rpc("seat_tournament_player", {
      p_tournament_id: t.id,
      p_player_id: playerId,
      p_table: tableNumber,
      p_seat: seatNumber,
    });

    if (seatError) {
      const message = String(seatError.message ?? "");
      if (message.includes("Seat already taken")) {
        return NextResponse.json(
          {
            error: `Место ${nameSeat(formats, tableNumber, seatNumber)} за столом ${tableNumber} уже занято`,
          },
          { status: 409 },
        );
      }
      if (message.includes("Player not found")) {
        return NextResponse.json({ error: "Игрок не найден" }, { status: 404 });
      }
      throw seatError;
    }
  }

  // A walk-in who had no number yet gets theirs now that the desk has sat them down.
  const seatedExtras = await loadTournamentExtras(t.id, auth.supabase);
  try {
    await ensureRegistrationNumber({
      extras: seatedExtras,
      playerId,
      supabase: auth.supabase,
      tournamentId: t.id,
    });
  } catch (error) {
    // The chair above is already written and stays written — same as a clashing card.
    if (!isRegistrationNumbersExhaustedError(error)) throw error;

    return NextResponse.json({ error: buildNumbersExhaustedMessage() }, { status: 409 });
  }

  if (!cardCode) {
    // Nothing to hand over but the seat, which is already saved. The player is read
    // back so the desk sees the same card it would have seen with one.
    const seated = await loadTournamentExtras(t.id, auth.supabase);
    const player = seated.players.find((item) => item.id === playerId);

    if (!player) return NextResponse.json({ error: "Игрок не найден" }, { status: 404 });

    return NextResponse.json({
      session: buildCardSession(player, "", getFinancePrices(seated.settings)),
    });
  }

  const { data, error } = await auth.supabase.rpc("assign_player_card", {
    p_tournament_id: t.id,
    p_player_id: playerId,
    p_card_code: cardCode,
  });

  if (error) {
    // The database refuses a card that is already out with someone else; that is an
    // everyday mistake at the door, not a server fault.
    const message = String(error.message ?? "");
    if (error.code === "PT409") return NextResponse.json({ error: message }, { status: 409 });
    if (message.includes("Card already issued")) {
      return NextResponse.json(
        { error: "Эта карта уже выдана другому игроку" },
        { status: 409 },
      );
    }
    if (message.includes("Player not found")) {
      return NextResponse.json({ error: "Игрок не найден" }, { status: 404 });
    }
    throw error;
  }

  return NextResponse.json({
    session: buildCardSession(data, cardCode, getFinancePrices(extras.settings)),
  });
}

/** Takes the card back at the end of the evening and frees it for the next player. */
export async function DELETE(request: Request) {
  const auth = await requireTmaAuth(request, { floorOnly: true });
  if (auth.error) return auth.error;

  const { data: t } = await gameQuery(auth.supabase, "id").single();
  if (!t) return NextResponse.json({ error: "No tournament" }, { status: 404 });

  const cardCode = normalizeCardCode(new URL(request.url).searchParams.get("code"));
  if (!cardCode) return NextResponse.json({ error: "Пустой код карты" }, { status: 400 });

  const { data, error } = await auth.supabase.rpc("release_player_card", {
    p_tournament_id: t.id,
    p_card_code: cardCode,
  });

  if (error) throw error;
  if (!data) return NextResponse.json({ error: "Карта ни за кем не закреплена" }, { status: 404 });

  return NextResponse.json({ released: true });
}
