import { after, NextResponse } from "next/server";
import { requireClientTmaAuth } from "@/lib/client-tma/require-auth";
import { countActiveSignups, getUserSignups, listEvents } from "@/lib/events/store";
import {
  holdsTicket,
  isEventEveningOpen,
  isUpcomingEvent,
  isWomenEntryWaived,
  waitlistOfferIsLive,
} from "@/lib/events/types";
import { findDuoInvitationEventIds } from "@/lib/events/duo";
import { announcePublishedEvents, publishDueEvents } from "@/lib/events/scheduled-publication";
import { readLateEntryWindows } from "@/lib/events/late-entry-store";
import { readClientLiveState } from "@/lib/client-tma/live-state";
import { readFavoriteHand } from "@/lib/players/favorite-hand";
import { avatarPhotos } from "@/lib/players/photo";
import { listShownHomeAnnouncements } from "@/lib/client/home-announcements-store";
import { readRulesAccepted } from "@/lib/client/club-rules-store";
import { getStatusBuyIn } from "@/lib/finance/status-prices";
import { loadActivePasses } from "@/lib/free-entries/passes";
import { readPlayerPricing } from "@/lib/players/games-played";

export const dynamic = "force-dynamic";

export async function GET(request: Request) {
  const auth = await requireClientTmaAuth(request);
  if (auth.error) return auth.error;

  const now = new Date();
  // A draft whose time has come goes up the moment anybody looks, instead of waiting for
  // the five-minute job; the messages about held tickets go out after the answer.
  const justPublished = await publishDueEvents(auth.supabase, now);
  if (justPublished.length > 0) {
    after(() => announcePublishedEvents(auth.supabase, justPublished));
  }

  const published = await listEvents(auth.supabase, { publishedOnly: true });

  const [mySignups, live, favoriteHand, announcements, rulesAccepted, pricing, activePasses] = await Promise.all([
    getUserSignups(auth.supabase, auth.user.id),
    // Carried with the screen it is drawn on: a card for the game under way would
    // otherwise cost every phone an extra round trip the moment the app opens. The
    // blind grid rides along once, and the countdown then runs on the phone.
    readClientLiveState(auth.supabase, { includeLevels: true }).catch((error) => {
      // The posters are the point of this screen; a missing card is not worth losing them.
      console.error("Failed to read the live tournament state", error);
      return null;
    }),
    // The player's own hand, for the face at the top of the screen.
    readFavoriteHand(auth.supabase, auth.user.id),
    // The club's cards for the carousel at the top, read with the screen they sit on.
    listShownHomeAnnouncements(auth.supabase, now),
    // Whether the home screen opens with the reminder about the club's rules.
    readRulesAccepted(auth.supabase, auth.user.id),
    readPlayerPricing(auth.supabase, {
      nickname: auth.user.display_name ?? "",
      telegramId: auth.user.telegram_id,
    }).catch((error) => {
      // The posters are the point of this screen; without a status they show the price list.
      console.error("Failed to read the player's pricing", error);
      return null;
    }),
    loadActivePasses(auth.supabase, auth.user, now),
  ]);

  // The posters still to come, and — while the cards are in the air — the one being
  // played. A game that has begun stays up only as long as it is actually being played:
  // the clock says when it is over, and once the desk finishes it the evening belongs
  // to the results rather than to a board still offering seats at it.
  const games = await Promise.all(published.filter(e => e.gameTemplateId && isEventEveningOpen(e, now))
    .map(e => readClientLiveState(auth.supabase, { game: e.id, includeLevels: true }).catch(() => null)));
  const liveGames = Object.fromEntries(games.flatMap(g => g?.eventId ? [[g.eventId, g]] : []));
  const isLivePoster = (event: (typeof published)[number]) => event.gameTemplateId ? !!liveGames[event.id] : live?.eventId
    ? event.id === live.eventId
    : live !== null && !event.lateEntryStage && isEventEveningOpen(event, now);
  const candidates = published.filter((event) =>
    isUpcomingEvent(event, now) || isEventEveningOpen(event, now) || isLivePoster(event),
  );
  const lateEntryWindows = await readLateEntryWindows(auth.supabase, candidates);
  const upcoming = candidates.filter((event) =>
    isUpcomingEvent(event, now, lateEntryWindows[event.id] ?? null) || isLivePoster(event),
  );

  const signupCounts = await countActiveSignups(
    auth.supabase,
    upcoming.map((event) => event.id),
  );

  const mineByEvent = new Map(mySignups.map((signup) => [signup.eventId, signup]));
  // Somebody may be waiting on this player at one of these evenings, or the club may be
  // holding a ticket for them: either way the card says so before they open it.
  const invitedTo = await findDuoInvitationEventIds(auth.supabase, {
    eventIds: upcoming.map((event) => event.id),
    userId: auth.user.id,
  });

  return NextResponse.json({
    announcements,
    // The game being played right now, or null when the room is quiet.
    live,
    liveGames,
    events: upcoming.map((event) => {
      const mine = mineByEvent.get(event.id);
      const status = mine?.status;
      const lateEntryWindow = lateEntryWindows[event.id] ?? null;

      return {
        ...event,
        lateEntryWindow,
        // What the club is waiting on this player to answer, if anything.
        // A partner who has already answered is not in the invitation query at all.
        awaiting:
          status === "reserved" && mine?.entryPriceOverride == null
            ? ("reserved" as const)
            : invitedTo.has(event.id)
              ? ("duo" as const)
              : null,
        signedUp: holdsTicket(status),
        entryPriceOverride: mine?.entryPriceOverride ?? null,
        signupsCount: signupCounts.get(event.id)?.total ?? 0,
        firstGame: mine?.entryPriceOverride == null && (pricing?.firstGame ?? false),
        // What the regular ticket costs this player by their status; null for the price list.
        statusBuyIn: mine?.entryPriceOverride ?? getStatusBuyIn(event.buyIn, pricing?.tier),
        womenEntryWaived: mine?.entryPriceOverride == null && isWomenEntryWaived(event, auth.user.gender),
        waitlisted: !event.inviteOnly && status === "waitlist",
        // A place is being held for them right now, and the bot's message only opens
        // the app: without this the card would look like any other evening they are
        // waiting on, and the half hour would run out on the wrong screen.
        waitlistOffered:
          !event.inviteOnly && lateEntryWindow?.open !== false && status === "waitlist" && waitlistOfferIsLive(mine?.waitlistOfferExpiresAt ?? null, now),
      };
    }),
    player: {
      // The home screen shows the player their own photo, uploaded or from Telegram.
      avatarIsCustom: Boolean(auth.user.avatar_is_custom),
      avatarUrl: avatarPhotos(auth.user).avatarUrl,
      displayName: auth.user.display_name,
      favoriteHand,
      freeEntries: {
        regular: activePasses.length,
      },
      profileSubmitted: Boolean(auth.user.profile_submitted_at),
      // False until the player ticks «С правилами ознакомлен» for the current rules.
      rulesAccepted,
      // Somebody who signed in on the web and has answered nothing yet may still be a
      // club member of years standing: they are asked first whether they have played
      // here, rather than being marched straight into a new questionnaire.
      canClaimProfile: Boolean(auth.user.yandex_id) && !auth.user.profile_submitted_at,
      // Already signs in with Yandex too: the mini-app stops offering the web app.
      webLinked: Boolean(auth.user.yandex_id),
      username: auth.user.username,
    },
  });
}
