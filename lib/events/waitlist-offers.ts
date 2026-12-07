import "server-only";

import type { SupabaseClient } from "@supabase/supabase-js";
import { notifyClientUser } from "@/lib/client-bot/notify";
import { countActiveSignups, listEventWaitlist } from "@/lib/events/store";
import { canRegisterForEvent } from "@/lib/events/late-entry-store";
import { countFreeSeats } from "@/lib/events/seats";
import {
  pickWaitlistOffers,
  WAITLIST_OFFER_MINUTES,
  waitlistOfferDeadline,
  waitlistOfferMessage,
  waitlistOfferMissedMessage,
} from "@/lib/events/waitlist";
import {
  buildRescheduleKeyboard,
  findRescheduleNotice,
  RESCHEDULE_ANSWER_MINUTES,
  rescheduleMissedText,
  rescheduleWaitlistText,
} from "@/lib/events/reschedule-notice";
import type { EventTicketType, TournamentEvent } from "@/lib/events/types";

/** A place now held for one player in the queue, and until when. */
export type WaitlistOffer = {
  expiresAt: Date;
  ticketType: EventTicketType;
  userId: string;
};

/**
 * Hands the places that are free right now to the players at the head of the queue.
 *
 * Called wherever a seat can come free — somebody cancels, somebody's half hour runs
 * out — and it is the same answer in both: count the room, take as many from the front
 * of the line as there are seats, hold each place for its player. Nothing is announced
 * here; the caller tells them, once the holds are written.
 *
 * The write is conditional, so two of these running at once cannot hold one seat twice:
 * a row that already carries a live hold updates nothing and is left out of the result.
 */
export async function offerFreedSeats(
  supabase: SupabaseClient,
  event: TournamentEvent,
  now: Date = new Date(),
): Promise<WaitlistOffer[]> {
  if (!event.isPublished || event.inviteOnly) return [];

  // Sign-ups close at some hour, and holding a seat past it helps nobody. A game that
  // moved to another hour gives the queue longer: it is asked a question, not handed a seat.
  const holdMinutes = findRescheduleNotice(event.id)
    ? RESCHEDULE_ANSWER_MINUTES
    : WAITLIST_OFFER_MINUTES;
  // A forecast does not shorten a hold if the clock is later paused. The player
  // can claim it only while registration is open.
  const deadline = event.lateEntryStage
    ? (await canRegisterForEvent(supabase, event, now) ? new Date(now.getTime() + holdMinutes * 60_000) : null)
    : waitlistOfferDeadline(event, now, holdMinutes);
  if (!deadline) return [];

  const [waitlist, counts] = await Promise.all([
    listEventWaitlist(supabase, event.id),
    countActiveSignups(supabase, [event.id], now),
  ]);

  const picks = pickWaitlistOffers(waitlist, countFreeSeats(event, counts.get(event.id)), now);
  const offers: WaitlistOffer[] = [];

  for (const entry of picks) {
    const { data, error } = await supabase
      .from("event_signups")
      .update({
        waitlist_offer_expires_at: deadline.toISOString(),
        waitlist_offered_at: now.toISOString(),
      })
      .eq("id", entry.id)
      .eq("status", "waitlist")
      .or(
        `waitlist_offer_expires_at.is.null,waitlist_offer_expires_at.lte.${now.toISOString()}`,
      )
      .select("id");

    if (error) throw error;
    // Somebody got there first: the hold on this row is not ours to announce.
    if ((data ?? []).length === 0) continue;

    offers.push({ expiresAt: deadline, ticketType: entry.ticketType, userId: entry.userId });
  }

  return offers;
}

/**
 * Lets go of the holds nobody answered, so the seats can go on down the queue.
 *
 * Only the hold is dropped. `waitlist_offered_at` stays: it is what remembers that this
 * player has already had their turn, so the seat carries on down the line instead of
 * being offered back to them every half hour until the evening starts.
 *
 * Returns the accounts whose turn passed, for the message that says so.
 */
export async function expireWaitlistOffers(
  supabase: SupabaseClient,
  eventId: string,
  now: Date = new Date(),
): Promise<string[]> {
  const { data, error } = await supabase
    .from("event_signups")
    .update({ waitlist_offer_expires_at: null })
    .eq("event_id", eventId)
    .eq("status", "waitlist")
    .not("waitlist_offer_expires_at", "is", null)
    .lte("waitlist_offer_expires_at", now.toISOString())
    .select("user_id");

  if (error) throw error;

  return (data ?? []).map((row) => String((row as { user_id: unknown }).user_id));
}

/**
 * Tells the player in the queue that a seat is being held for them.
 *
 * A game that moved to another hour asks them the same question its seat holders were
 * asked, with the same two buttons, so "yes" takes the seat without a trip into the app.
 */
export async function announceWaitlistOffer(
  supabase: SupabaseClient,
  event: Pick<TournamentEvent, "id" | "title">,
  offer: WaitlistOffer,
): Promise<boolean> {
  const notice = findRescheduleNotice(event.id);
  if (notice) {
    const delivered = await notifyClientUser(
      supabase,
      offer.userId,
      rescheduleWaitlistText(notice, offer.expiresAt),
      buildRescheduleKeyboard(event.id),
    );

    // Nobody answers a question that never arrived — a player on the web, or one who
    // blocked the bot. Their turn ends now, and the next tick of the cron passes the
    // seat on instead of it sitting out the hour.
    if (!delivered) {
      const { error } = await supabase
        .from("event_signups")
        .update({ waitlist_offer_expires_at: new Date().toISOString() })
        .eq("event_id", event.id)
        .eq("user_id", offer.userId)
        .eq("status", "waitlist");

      if (error) console.error("Could not end an undelivered queue turn", { error, offer });
    }

    return delivered;
  }

  return notifyClientUser(
    supabase,
    offer.userId,
    waitlistOfferMessage(event.title, offer.ticketType, offer.expiresAt),
  );
}

/** Tells the player in the queue that their turn passed in silence. */
export async function announceWaitlistOfferMissed(
  supabase: SupabaseClient,
  event: Pick<TournamentEvent, "id" | "title">,
  userId: string,
): Promise<boolean> {
  const text = findRescheduleNotice(event.id)
    ? rescheduleMissedText(event.title)
    : waitlistOfferMissedMessage(event.title);

  return notifyClientUser(supabase, userId, text);
}
