import { NextResponse } from "next/server";
import { requireClientTmaAuth } from "@/lib/client-tma/require-auth";
import { countActiveSignups, getEvent, getUserSignups } from "@/lib/events/store";
import { countFreeSeats } from "@/lib/events/seats";
import { findDuoInvitation } from "@/lib/events/duo";
import {
  holdsTicket,
  isCancellationClosed,
  isEventEveningOpen,
  isReservableTicket,
  isWomenEntryWaived,
  waitlistOfferIsLive,
} from "@/lib/events/types";
import { buildDuoInviteLinks } from "@/lib/events/duo-invite-links";
import { loadEntryDiscounts, loadPassHolds } from "@/lib/free-entries/holds";
import { loadActivePasses, summarizeFreePasses } from "@/lib/free-entries/passes";
import { buildSignupBanMessage, isSignupBanned, readSignupBan } from "@/lib/client-bot/signup-ban";
import { readLateEntryWindows } from "@/lib/events/late-entry-store";
import { readClientLiveState } from "@/lib/client-tma/live-state";
import { readSignupDebt } from "@/lib/debts/store";
import { buildSeasonTopMessage } from "@/lib/events/signup-gates";
import { readSeasonTopPlace } from "@/lib/events/season-top";
import { getStatusBuyIn } from "@/lib/finance/status-prices";
import { readPlayerPricing } from "@/lib/players/games-played";

export const dynamic = "force-dynamic";

export async function GET(request: Request, { params }: { params: Promise<{ id: string }> }) {
  const auth = await requireClientTmaAuth(request);
  if (auth.error) return auth.error;

  const id = (await params).id;
  const event = await getEvent(auth.supabase, id);

  if (!event || !event.isPublished) {
    return NextResponse.json({ error: "not_found", message: "Турнир не найден." }, { status: 404 });
  }

  const now = new Date();
  const [signupCounts, mySignups, invitation, passHolds, activePasses, bannedUntil, debtMessage, live, lateEntryWindows, pricing, discounts] = await Promise.all([
    countActiveSignups(auth.supabase, [event.id]),
    getUserSignups(auth.supabase, auth.user.id),
    // Somebody may be waiting on this player to say they are coming as their +1.
    findDuoInvitation(auth.supabase, { eventId: event.id, userId: auth.user.id }),
    loadPassHolds(auth.supabase, auth.user, now),
    loadActivePasses(auth.supabase, auth.user, now),
    // Said on the screen rather than only in answer to a tap: a player barred from
    // signing up should read why before they try, not after.
    readSignupBan(auth.supabase, auth.user.id),
    // An unpaid evening closes sign-ups the same way, and is said the same way.
    readSignupDebt(auth.supabase, auth.user.id, now),
    // The game under way rides along with its own poster, as it does with the board: the
    // page would otherwise draw the evening as a quiet one until the phone's next beat, a
    // minute after it opened. Only tonight's poster asks — no other has a game to follow.
    isEventEveningOpen(event, now)
      ? readClientLiveState(auth.supabase, { includeLevels: true, ...(event.gameTemplateId ? { game: event.id } : {}) }).catch((error) => {
          // The poster is the point of this screen; a missing card is not worth losing it.
          console.error("Failed to read the live tournament state", error);
          return null;
        })
      : null,
    readLateEntryWindows(auth.supabase, [event]),
    readPlayerPricing(auth.supabase, {
      nickname: auth.user.display_name ?? "",
      telegramId: auth.user.telegram_id,
    }).catch((error) => {
      // The poster is the point of this screen; without a status it shows the price list.
      console.error("Failed to read the player's pricing", error);
      return null;
    }),
    auth.user.entry_discounts ? loadEntryDiscounts(auth.supabase, auth.user, now, event.id) : null,
  ]);

  const lateEntryWindow = lateEntryWindows[event.id] ?? null;
  const mySignup = mySignups.find((signup) => signup.eventId === event.id) ?? null;
  const taken = signupCounts.get(event.id);
  // A game closed to the top of the rating says so to a player in it before they tap,
  // and the place they hold. Only asked of somebody who could still sign up: a seat they
  // hold, or one the club put aside for them, stays theirs.
  const seasonTopPlace =
    !event.inviteOnly && event.seasonTopExcluded && !holdsTicket(mySignup?.status) && mySignup?.status !== "reserved"
      ? await readSeasonTopPlace(auth.supabase, {
          nickname: auth.user.display_name,
          telegramId: auth.user.telegram_id,
          top: event.seasonTopExcluded,
        }).catch((error) => {
          // The poster is the point of this screen; the tap itself is checked again.
          console.error("Failed to read the player's place in the season", error);
          return null;
        })
      : null;

  return NextResponse.json({
    event: {
      ...event,
      lateEntryWindow,
      // What the player already asked for, so the page can say it back to them —
      // including the partner on a "1+1" and whether they have answered yet.
      partnerConfirmed: Boolean(mySignup?.duoConfirmedAt),
      // The link the buyer is waiting on, so the screen can offer it again rather than
      // making them start the ticket over to see it.
      inviteToken: mySignup?.duoInviteToken ?? null,
      inviteLinks: await buildDuoInviteLinks(mySignup?.duoInviteToken ?? null),
      partnerIsMember: mySignup?.duoPartnerUserId != null,
      partnerName: mySignup?.duoPartnerName ?? null,
      // Asked by name, so a status added later cannot fall through as a ticket.
      signedUp: holdsTicket(mySignup?.status),
      // The desk has sat them down — they may be out already: the seat is being played
      // in, and the screen stops offering to give it back.
      cancellationClosed: mySignup?.entryPriceOverride != null || isCancellationClosed(mySignup?.status),
      entryPriceOverride: mySignup?.entryPriceOverride ?? null,
      // Their place went to somebody in the queue. Said out loud on the screen: the
      // player is neither signed up nor free to sign up again while the room is full.
      seatGivenAway: mySignup?.status === "no_show",
      // A ticket the admin put aside, waiting to be confirmed. Only the three the club
      // sells can be held: the "+1" half is given away by invitation, never reserved.
      reservedTicket:
        mySignup?.status === "reserved" && mySignup.entryPriceOverride == null && isReservableTicket(mySignup.ticketType)
          ? mySignup.ticketType
          : null,
      waitlisted: !event.inviteOnly && mySignup?.status === "waitlist",
      // The queue reached this player: the seat is theirs alone until this moment, and
      // the screen says so — the room reads full to everyone else, including the count
      // right beside it.
      waitlistOfferExpiresAt:
        !event.inviteOnly && lateEntryWindow?.open !== false && mySignup?.status === "waitlist" &&
        waitlistOfferIsLive(mySignup.waitlistOfferExpiresAt, now)
          ? mySignup.waitlistOfferExpiresAt
          : null,
      signupsCount: taken?.total ?? 0,
      firstGame: mySignup?.entryPriceOverride == null && (pricing?.firstGame ?? false),
      // What the regular ticket costs this player by their status; null for the price list.
      statusBuyIn: mySignup?.entryPriceOverride ?? getStatusBuyIn(event.buyIn, pricing?.tier),
      womenEntryWaived: mySignup?.entryPriceOverride == null && isWomenEntryWaived(event, auth.user.gender),
      // The status itself, so the page can say what else it pays less for.
      statusTier: pricing?.tier ?? null,
      ticketType: mySignup?.ticketType ?? "regular",
      usePass: mySignup?.usePass ?? "none",
    },
    // The invitation is dropped once this player has answered it: the banner asks a
    // question, and an answered one has nothing left to ask.
    duoInvite:
      invitation && !invitation.joined && mySignup?.ticketType !== "duo_plus_one"
        ? { hostName: invitation.hostName }
        : null,
    freeSeats: countFreeSeats(event, taken),
    // Null unless this game is closed to the top of the rating and the player is in it.
    seasonTopBlock:
      seasonTopPlace !== null && event.seasonTopExcluded
        ? { message: buildSeasonTopMessage(event.seasonTopExcluded, seasonTopPlace) }
        : null,
    // Null unless the club has barred this player from signing up right now.
    signupBan: isSignupBanned(bannedUntil)
      ? { message: buildSignupBanMessage(bannedUntil as string), until: bannedUntil }
      : // A seat taken before the debt closed sign-ups stays theirs, and so does the
        // screen that shows it — with the button to give it back.
        debtMessage && !holdsTicket(mySignup?.status)
        ? { message: debtMessage, until: null }
        : null,
    // The passes the player can still choose for this game: one already promised to
    // another game is counted out, and named, so the screen can say where it went.
    freeEntries: {
      ...summarizeFreePasses({
        eventStartsAt: event.startsAt,
        exceptEventId: event.id,
        holds: passHolds,
        now,
        passes: activePasses,
      }),
      ...discounts,
    },
    profileSubmitted: Boolean(auth.user.profile_submitted_at),
    // The game being played tonight, or null when this poster has none to follow.
    live: live?.eventId && live.eventId !== event.id ? null : live,
  });
}
