import { selectedGame, gameQuery } from "@/lib/games/scope";
import { NextResponse } from "next/server";
import {
  countActiveSignups,
  listEventSignups,
  listEventWaitlist,
  listEvents,
} from "@/lib/events/store";
import { canRegisterForEvent } from "@/lib/events/late-entry-store";
import { requireTmaAuth } from "@/lib/tma/require-auth";
import {
  isEventOpenForSeating,
  isEventPlayingToday,
  waitlistOfferIsLive,
} from "@/lib/events/types";
import { readTableFormats } from "@/lib/tables/seating";
import { loadTournamentExtras } from "@/lib/tournament-extras";

export const dynamic = "force-dynamic";

/**
 * The sign-up list an admin works through on game day, and the evenings around it.
 *
 * The club posts a week at a time, so the desk is asked about more than tonight: who is
 * coming on Thursday, whether Sunday is filling up. Every published evening still ahead
 * is offered, the nearest opens by default, and only the one being played can be seated
 * from — a Thursday player dropped into tonight's tournament sits at a table nobody
 * expects them at.
 */
export async function GET(request: Request) {
  const auth = await requireTmaAuth(request);
  if (auth.error) return auth.error;

  const { data: t } = await gameQuery(auth.supabase, "id").single();
  if (!t) return NextResponse.json({ error: "No tournament" }, { status: 404 });

  const now = new Date();
  const published = await listEvents(auth.supabase, { publishedOnly: true });
  // Keep the evening on the desk's list after registration closes.
  const game = selectedGame(auth.supabase);
  const open = published.filter(item => (game ? item.id === game : !item.gameTemplateId)
    && isEventOpenForSeating(item, now));
  const asked = new URL(request.url).searchParams.get("eventId");
  const event = open.find((item) => item.id === asked) ?? open[0] ?? null;
  const isToday = event ? isEventPlayingToday(event, now) : false;

  const [extras, signups, waitlist, counts, registrationClosed] = await Promise.all([
    loadTournamentExtras(t.id, auth.supabase),
    event ? listEventSignups(auth.supabase, event.id) : [],
    // The queue is read alongside the sign-ups: when somebody does not turn up, the
    // desk gives their place to the next player in line rather than leaving a chair
    // empty at a sold-out table.
    event ? listEventWaitlist(auth.supabase, event.id) : [],
    countActiveSignups(
      auth.supabase,
      open.map((item) => item.id),
    ),
    isToday && event && (event.lateEntryStage || game) ? canRegisterForEvent(auth.supabase, event, now).then((open) => !open) : false,
  ]);
  const seatingOpen = isToday && !registrationClosed;

  // The roster is tonight's and says nothing about Thursday: without this, a player at
  // the table now would show as seated on every evening they are signed up for.
  const seatedTelegramIds = new Set(
    isToday ? extras.players.map((player) => Number(player.telegramId)).filter(Boolean) : [],
  );
  // A player who joined through the web is at the table under their account and no
  // Telegram id at all, so that is what the roster is matched on.
  const seatedAccountIds = new Set(
    isToday
      ? extras.players.map((player) => player.accountId).filter((id): id is string => Boolean(id))
      : [],
  );
  const isAtATable = (userId: string, telegramId: number | null) =>
    seatedAccountIds.has(userId) || (telegramId !== null && seatedTelegramIds.has(telegramId));

  return NextResponse.json({
    event: event
      ? { id: event.id, registrationClosed, seatingOpen, startsAt: event.startsAt, title: event.title }
      : null,
    // Every evening the desk may be asked about, nearest first.
    events: open.map((item) => ({
      id: item.id,
      signupsCount: counts.get(item.id)?.total ?? 0,
      startsAt: item.startsAt,
      title: item.title,
    })),
    signups: signups.map((signup) => ({
      id: signup.id,
      name: signup.displayName ?? "Без никнейма",
      // They never came and their place went to the queue. Kept on the list so the desk
      // can say what happened if they turn up late.
      noShow: signup.status === "no_show",
      // Who the player is bringing on a "1+1", so the desk expects two of them.
      partnerName: signup.duoPartnerName,
      // A ticket the admin put aside and the player has yet to answer. It holds a seat,
      // so the desk expects them — but nobody has said they are coming.
      reserved: signup.status === "reserved",
      seated: signup.status === "seated" || isAtATable(signup.userId, signup.telegramId),
      telegramId: signup.telegramId,
      // The ticket the player asked for, so the desk starts from their choice.
      ticketType: signup.ticketType,
      // What the player chose to pay with, so the desk knows before handing the card.
      usePass: signup.usePass,
      // The account is who this is: a web player has no Telegram id to be found by.
      userId: signup.userId,
      username: signup.username,
    })),
    // The plan is drawn with the chairs the club has put at each table tonight.
    seatsPerTable: Math.max(1, Number(extras.settings.maxPlayersPerTable ?? 1)),
    tableFormats: readTableFormats(
      extras.settings.maxPlayersPerTable,
      extras.tableFormats,
      extras.settings.tablesCount,
    ),
    tablesCount: Math.max(1, Number(extras.settings.tablesCount ?? 1)),
    // Standing in line, in the order it formed. A place in the queue is not a ticket:
    // the desk seats one of these only in somebody else's stead.
    waitlist: waitlist.map((entry) => ({
      id: entry.id,
      name: entry.displayName ?? "Без никнейма",
      // A place freed by an app cancellation is held for whoever is at the head of the
      // queue. The desk sees whose it is and until when, so it does not hand the same
      // seat to somebody standing at the door.
      offerExpiresAt: waitlistOfferIsLive(entry.waitlistOfferExpiresAt, now)
        ? entry.waitlistOfferExpiresAt
        : null,
      // Somebody the desk added by hand is already playing, whatever their row still
      // says. Reading it off the roster costs nothing and covers every way to a chair
      // that does not go through this screen.
      seated: isAtATable(entry.userId, entry.telegramId),
      telegramId: entry.telegramId,
      ticketType: entry.ticketType,
      userId: entry.userId,
      username: entry.username,
    })),
  });
}
