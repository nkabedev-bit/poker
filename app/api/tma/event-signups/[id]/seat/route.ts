import { gameConflict, verifyTransfer } from "@/lib/games/transfer";
import { gamesEnabled } from "@/lib/games/store";
import { getEvent } from "@/lib/events/store";
import { canRegisterForEvent } from "@/lib/events/late-entry-store";
import { selectedGame, gameQuery } from "@/lib/games/scope";
import { NextResponse } from "next/server";
import { adjustFreeEntries } from "@/lib/free-entries/adjust";
import { loadActivePasses } from "@/lib/free-entries/passes";
import { requireTmaAuth } from "@/lib/tma/require-auth";
import { buildCardSession, normalizeCardCode } from "@/lib/cards/card-code";
import { getFinancePrices } from "@/lib/finance/player-charge";
import { readLateEntryWindows } from "@/lib/events/late-entry-store";
import { isEventEntryWaived } from "@/lib/events/types";
import { loadTournamentExtras } from "@/lib/tournament-extras";
import {
  appendTournamentPlayerWithRegistrationNumber,
  buildNumbersExhaustedMessage,
  buildRegistrationFullMessage,
  isRegistrationNumbersExhaustedError,
  isTournamentRegistrationCapacityError,
} from "@/lib/tournament-player-registration";
import type { TournamentPlayer } from "@/lib/timer/types";
import { isSeatAtTable, nameSeat, readTableFormats } from "@/lib/tables/seating";

export const dynamic = "force-dynamic";

/** Seats a player who signed up: the sign-up becomes a row in the live roster. */
export async function POST(request: Request, { params }: { params: Promise<{ id: string }> }) {
  const auth = await requireTmaAuth(request);
  if (auth.error) return auth.error;

  const { data: t } = await gameQuery(auth.supabase, "id, public_token, starting_stack")
    .single();

  if (!t) return NextResponse.json({ error: "No tournament" }, { status: 404 });

  const id = (await params).id;
  const body = await request.json().catch(() => ({}));
  const tableNumber = Number(body.table);
  const seatNumber = Number(body.seat);
  // Seating and handing over a card are one movement at the door, so the card travels
  // with this request instead of costing a second round trip.
  const cardCode = normalizeCardCode(body.cardCode);

  // `!user_id` picks the account the sign-up belongs to: several columns of the row
  // point at client_bot_users, and an unnamed embed is ambiguous.
  const { data: signup, error: signupError } = await auth.supabase
    .from("event_signups")
    .select(
      "id, event_id, user_id, telegram_id, status, use_pass, ticket_type, entry_price_override, free_reentry, client_bot_users!user_id(display_name, free_entries, gender), tournament_events(buy_in, free_entry_for_women, free_pass_excluded, late_entry_stage)",
    )
    .eq("id", id)
    .maybeSingle();

  if (signupError) throw signupError;
  if (!signup) return NextResponse.json({ error: "Заявка не найдена" }, { status: 404 });

  // A player from the queue is seated like anybody else, in nobody's stead: people come
  // late, and the desk cannot tell at the door who of those signed up will still turn
  // up. The room is held to its chairs and the evening's numbers, both checked below.
  const signupStatus = String((signup as { status?: unknown }).status ?? "");

  if (gamesEnabled()) {
    const poster = await getEvent(auth.supabase, signup.event_id);
    const game = selectedGame(auth.supabase);
    if (!poster?.isPublished || (game ? signup.event_id !== game : !!poster.gameTemplateId)) {
      return NextResponse.json({ error: "Заявка относится к другой игре" }, { status: 409 });
    }
    if (game && (!["signed_up", "reserved", "seated", "waitlist"].includes(signupStatus)
      || !(await canRegisterForEvent(auth.supabase, poster)))) {
      return NextResponse.json({ error: "Заявка недействительна или регистрация закрыта" }, { status: 409 });
    }
  }
  const extras = await loadTournamentExtras(t.id, auth.supabase);
  if (extras.shotoutFinalStartedAt) {
    return NextResponse.json({ error: "Поздняя регистрация закрыта: идёт финал Shotout" }, { status: 409 });
  }
  const tablesCount = Math.max(1, Number(extras.settings.tablesCount ?? 1));
  if (!Number.isInteger(tableNumber) || tableNumber < 1 || tableNumber > tablesCount) {
    return NextResponse.json({ error: "Выберите номер стола" }, { status: 400 });
  }

  // The chair has to exist in the room: each table is dealt in the format the settings
  // give it, or the one the desk changed it to tonight.
  const formats = readTableFormats(extras.settings.maxPlayersPerTable, extras.tableFormats, tablesCount);
  if (!Number.isInteger(seatNumber) || !isSeatAtTable(formats, tableNumber, seatNumber)) {
    return NextResponse.json({ error: "Выберите место за столом" }, { status: 400 });
  }

  // A player who signed in on the web has no Telegram id at all: `Number(null)` is 0,
  // and seating two of them would have them share a seat. The account is what tells
  // them apart, and the Telegram id is only carried when there really is one.
  const rawTelegramId = Number((signup as { telegram_id: unknown }).telegram_id);
  const telegramId = Number.isInteger(rawTelegramId) && rawTelegramId > 0 ? rawTelegramId : null;
  const accountId = String((signup as { user_id: unknown }).user_id ?? "") || null;
  const embedded = (signup as Record<string, unknown>).client_bot_users;
  const player = (Array.isArray(embedded) ? embedded[0] : embedded) as
    | { display_name?: string | null; free_entries?: number | null; gender?: string | null }
    | undefined;
  const name = player?.display_name?.trim();
  const linkedEvent = (signup as Record<string, unknown>).tournament_events;
  const event = (Array.isArray(linkedEvent) ? linkedEvent[0] : linkedEvent) as
    | { buy_in?: number; free_entry_for_women?: boolean; free_pass_excluded?: boolean; late_entry_stage?: string | null }
    | undefined;
  // Queue seats are regular tickets. A pair that already holds its ticket keeps its own price.
  const signupTicket =
    signupStatus === "waitlist" ? "regular" : (signup as { ticket_type?: unknown }).ticket_type;
  const duoTicket = signupTicket === "duo" || signupTicket === "duo_plus_one";
  const override: number | null = signup.entry_price_override ?? null;
  const entryWaived = override != null ? override === 0 : isEventEntryWaived(
    { buyIn: duoTicket ? undefined : event?.buy_in, freeEntryForWomen: event?.free_entry_for_women === true },
    player?.gender,
  );
  const requestedPass = (signup as { use_pass?: unknown }).use_pass;

  if (!name) {
    return NextResponse.json({ error: "У игрока нет никнейма в анкете" }, { status: 400 });
  }

  if (!(await verifyTransfer(auth.supabase, body, accountId))) {
    return NextResponse.json({ error: "Проверьте вылет и анкету игрока" }, { status: 409 });
  }
  const alreadySeated = extras.players.find((item) =>
    accountId && item.accountId
      ? item.accountId === accountId
      : telegramId !== null && Number(item.telegramId) === telegramId,
  );
  if (alreadySeated) {
    await auth.supabase
      .from("event_signups")
      .update({
        status: "seated",
        ...(entryWaived || alreadySeated.entryWaived || alreadySeated.statusGames === 0 ||
          (requestedPass === "discount" && !alreadySeated.entryDiscount) ? { use_pass: "none" } : {}),
      })
      .eq("id", id);
    return NextResponse.json({ alreadySeated: true, player: alreadySeated });
  }

  if (event?.late_entry_stage) {
    const eventId = String(signup.event_id);
    const windows = await readLateEntryWindows(auth.supabase, [{ id: eventId, lateEntryStage: event.late_entry_stage }]);
    if (!windows[eventId]?.open) {
      return NextResponse.json({
        error: "Поздняя регистрация закрыта. Чтобы посадить игрока, добавьте его через «+» во вкладке «Игроки».",
      }, { status: 409 });
    }
  }

  // Two people cannot be given one chair: the admin seats players one at a time, and
  // between opening the plan and tapping it someone else may have taken the seat.
  const seatTaken = extras.players.find(
    (item) =>
      item.status === "active" && item.table === tableNumber && item.seat === seatNumber,
  );

  if (seatTaken) {
    return NextResponse.json(
      {
        error: `Место ${nameSeat(formats, tableNumber, seatNumber)} за столом ${tableNumber} занято: ${seatTaken.name}`,
      },
      { status: 409 },
    );
  }

  // The player picked a free entry when signing up; it is spent here, at the door, and
  // only if they still hold an active (non-expired) pass.
  const activePasses =
    !duoTicket && !entryWaived && requestedPass === "regular" && accountId
      ? await loadActivePasses(auth.supabase, {
          free_entries: player?.free_entries ?? 0,
          id: accountId,
        })
      : [];
  const reservedPass =
    !duoTicket && !entryWaived && requestedPass === "regular" && activePasses.length > 0
      ? ("regular" as const)
      : null;
  const discount = requestedPass === "discount" && accountId && !duoTicket && !entryWaived &&
    event?.free_pass_excluded !== true && (signupStatus === "signed_up" || signupStatus === "reserved");

  const playerDraft: TournamentPlayer = {
    accountId,
    addons: 0,
    duoTicket,
    ...(discount ? { entryDiscount: 50 as const } : {}),
    ...(entryWaived ? { entryWaived } : {}),
    ...(override != null ? { entryPriceOverride: override } : {}),
    ...(signup.free_reentry === true ? { freeReentry: true } : {}),
    freePass: reservedPass,
    bountyChipsTotal: 0,
    bountyCount: 0,
    finishPlace: null,
    id: crypto.randomUUID(),
    name,
    rebuys: 0,
    registeredVia: "client_bot",
    seat: seatNumber,
    stack: t.starting_stack,
    status: "active",
    table: tableNumber,
    telegramId,
  };

  let seatedPlayer;
  try {
    seatedPlayer = await appendTournamentPlayerWithRegistrationNumber({
      ...(discount ? { discountSignupId: id } : {}),
      extras,
      player: playerDraft,
      publicToken: t.public_token,
      redirectTo: "/tma/players",
      supabase: auth.supabase,
      tournamentId: t.id,
    });
  } catch (error) {
    if (typeof error === "object" && error !== null && "message" in error && error.message === "Discount no longer available") {
      return NextResponse.json({ error: "Скидка больше не закреплена за этой записью. Обновите список." }, { status: 409 });
    }
    if (gameConflict(error)) return NextResponse.json({ error: gameConflict(error) }, { status: 409 });
    if (isTournamentRegistrationCapacityError(error)) {
      return NextResponse.json(
        {
          error: buildRegistrationFullMessage(
            error,
            extras.players.filter(
              (item) => item.status === "active" && Boolean(item.table) && Boolean(item.seat),
            ).length,
          ),
        },
        { status: 409 },
      );
    }
    // Running out of numbers is an everyday answer the desk can act on, not a server
    // fault: without this the admin was told "не удалось посадить игрока" and nothing more.
    if (isRegistrationNumbersExhaustedError(error)) {
      return NextResponse.json(
        { error: buildNumbersExhaustedMessage() },
        { status: 409 },
      );
    }
    throw error;
  }

  // A queue entry that has been seated is a regular ticket now.
  const passUsed = seatedPlayer.freePass ?? null;
  const seatedUpdate = {
    status: "seated",
    ...(signupStatus === "waitlist" ? { ticket_type: "regular" } : {}),
    ...(((seatedPlayer.entryWaived || seatedPlayer.statusGames === 0) && requestedPass === "regular") ||
      (requestedPass === "discount" && !seatedPlayer.entryDiscount)
      ? { use_pass: "none" }
      : {}),
  };

  const spendPass = async () => {
    if (!passUsed) return;

    try {
      await adjustFreeEntries(auth.supabase, {
        delta: -1,
        holder: { accountId },
        source: "seat",
      });
    } catch (passError) {
      console.error("Failed to spend a free entry", passError);
    }
  };

  let session = null;
  if (cardCode) {
    const { data: carded, error: cardError } = await auth.supabase.rpc("assign_player_card", {
      p_tournament_id: t.id,
      p_player_id: seatedPlayer.id,
      p_card_code: cardCode,
    });

    // The player is seated by now, and a clashing card must not undo that: the seat
    // stands, the admin is told, and they scan a different card.
    if (cardError) {
      const message = String(cardError.message ?? "");
      if (cardError.code !== "PT409" && !message.includes("Card already issued")) throw cardError;

      session = null;
      await auth.supabase.from("event_signups").update(seatedUpdate).eq("id", id);
      await spendPass();

      return NextResponse.json({
        cardError: "Эта карта уже выдана другому игроку",
        passUsed,
        player: seatedPlayer,
      });
    }

    session = buildCardSession(carded, cardCode, getFinancePrices(extras.settings));
  }

  await auth.supabase.from("event_signups").update(seatedUpdate).eq("id", id);
  await auth.supabase
    .from("client_bot_users")
    .update({ registered_at: new Date().toISOString(), registered_player_id: seatedPlayer.id })
    .eq("id", accountId);

  await spendPass();

  return NextResponse.json({
    passUsed,
    player: seatedPlayer,
    session,
  });
}
