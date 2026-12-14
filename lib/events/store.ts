import "server-only";
import { selectedGame } from "@/lib/games/scope";

import type { SupabaseClient } from "@supabase/supabase-js";
import {
  SEAT_TAKING_STATUSES,
  isEventPlayingToday,
  mapEventRow,
  mapSignupRow,
  takesSeat,
  toEventRow,
  type EventSignup,
  type EventSignupStatus,
  type TournamentEvent,
} from "@/lib/events/types";
import { readAllPages } from "@/lib/supabase/read-all-pages";

const BASE_EVENT_COLUMNS =
  "id, title, badge, starts_at, late_entry_stage, late_entry_until, max_players, max_duo_tickets, buy_in, duo_buy_in, starting_stack, venue_address, rules_text, features_text, poster_url, is_published, invite_only, signup_opens_at, season_top_excluded, free_pass_excluded, free_entry_for_women";

const EVENT_COLUMNS: string = process.env.TOURNAMENT_GAMES === "1" ? `game_template_id, late_entry_finished_at, ${BASE_EVENT_COLUMNS}` as const : BASE_EVENT_COLUMNS;

const SIGNUP_COLUMNS =
  "id, event_id, user_id, telegram_id, status, ticket_type, use_pass, entry_price_override, created_at, duo_partner_user_id, duo_partner_name, duo_host_user_id, duo_confirmed_at, duo_invite_token, notified_at, waitlist_offer_expires_at, waitlist_offered_at";

export type EventSignupWithPlayer = EventSignup & {
  displayName: string | null;
  username: string | null;
};

export async function listEvents(
  supabase: SupabaseClient,
  { publishedOnly = false }: { publishedOnly?: boolean } = {},
): Promise<TournamentEvent[]> {
  // Every event, a page at a time: oldest first, so past a thousand the newest — the
  // ones still ahead — are the ones a single request would have dropped.
  const rows = await readAllPages<Record<string, unknown>>((from, to) => {
    let query = supabase.from("tournament_events").select(EVENT_COLUMNS).order("starts_at").order("id");
    if (publishedOnly) query = query.eq("is_published", true);
    return query.range(from, to);
  });

  return rows.map((row) => mapEventRow(row));
}

/**
 * Closes the sign-up of somebody the desk put at a table by hand.
 *
 * A guest can reach a chair without going through their own sign-up: the queue had
 * nobody to replace, or they walked in with a ticket and were typed in at the desk. The
 * tournament counted them and their evening was credited, while their row went on
 * standing in the queue as though they were still waiting outside.
 *
 * Only tonight's game, and only a row that is still waiting for something: a cancelled
 * sign-up stays cancelled, and a no-show is not resurrected by a namesake at a table.
 */
export async function markTonightSignupSeated(
  supabase: SupabaseClient,
  userId: string,
  now: Date = new Date(),
): Promise<boolean> {
  const published = await listEvents(supabase, { publishedOnly: true });
  const game = selectedGame(supabase);
  const tonight = published.find(event => game ? event.id === game :
    !event.gameTemplateId && isEventPlayingToday(event, now));
  if (!tonight) return false;

  const { data, error } = await supabase
    .from("event_signups")
    .update({ status: "seated" })
    .eq("event_id", tonight.id)
    .eq("user_id", userId)
    .in("status", ["waitlist", "signed_up", "reserved"])
    .select("id");

  if (error) throw error;
  return (data ?? []).length > 0;
}

export async function readSignupFreeReentry(supabase: SupabaseClient, eventId: string, userId: string) {
  const { data, error } = await supabase.from("event_signups")
    .select("free_reentry")
    .eq("event_id", eventId)
    .eq("user_id", userId)
    .maybeSingle();

  if (error) throw error;
  return data?.free_reentry === true;
}

export async function getEvent(
  supabase: SupabaseClient,
  id: string,
): Promise<TournamentEvent | null> {
  const { data, error } = await supabase
    .from("tournament_events")
    .select(EVENT_COLUMNS)
    .eq("id", id)
    .maybeSingle();

  if (error) throw error;
  return data ? mapEventRow(data as unknown as Record<string, unknown>) : null;
}

export async function saveEvent(
  supabase: SupabaseClient,
  event: Omit<TournamentEvent, "id"> & { id?: string },
): Promise<TournamentEvent> {
  const row = toEventRow(event);
  const query = event.id
    ? supabase.from("tournament_events").update(row).eq("id", event.id)
    : supabase.from("tournament_events").insert(row);

  const { data, error } = await query.select(EVENT_COLUMNS).single();
  if (error) throw error;

  return mapEventRow(data as unknown as Record<string, unknown>);
}

export async function deleteEvent(supabase: SupabaseClient, id: string) {
  const { error } = await supabase.from("tournament_events").delete().eq("id", id);
  if (error) throw error;
}

/** Live sign-up counts per event id — cancelled requests do not take a seat. */
export type EventSignupCount = { duo: number; regular: number; total: number };

/**
 * How many seats of each kind an event has spoken for. The two are counted apart: the
 * club opens a different number of regular seats and "1+1" tickets, so selling out the
 * pairs must not close the regular seats.
 *
 * A "1+1" is one ticket held by two people: the buyer spends it, and the +1 who joins
 * them takes nothing more — their seat was sold with it. `total` counts heads instead of
 * rows, because that is how many players the club expects through the door: a member
 * brought as a +1 has a row of their own, while a guest from outside is only a name on
 * the buyer's.
 */
export async function countActiveSignups(
  supabase: SupabaseClient,
  eventIds: string[],
  now: Date = new Date(),
): Promise<Map<string, EventSignupCount>> {
  const counts = new Map<string, EventSignupCount>();
  if (eventIds.length === 0) return counts;

  const { data, error } = await supabase
    .from("event_signups")
    .select(
      "event_id, status, ticket_type, duo_partner_name, duo_partner_user_id, waitlist_offer_expires_at",
    )
    .in("event_id", eventIds)
    // Standing in line takes no seat — the queue exists because the room is full. The
    // exception is the place the club is holding for whoever is at its head: it is read
    // here as taken, so nobody else is sold the seat that was just offered to them.
    .in("status", [...SEAT_TAKING_STATUSES, "waitlist"]);

  if (error) throw error;

  for (const row of data ?? []) {
    const record = row as {
      duo_partner_name: unknown;
      duo_partner_user_id: unknown;
      event_id: unknown;
      status: unknown;
      ticket_type: unknown;
      waitlist_offer_expires_at: unknown;
    };

    if (
      !takesSeat(
        record.status as EventSignupStatus,
        typeof record.waitlist_offer_expires_at === "string"
          ? record.waitlist_offer_expires_at
          : null,
        now,
      )
    ) {
      continue;
    }

    const eventId = String(record.event_id);
    const taken = counts.get(eventId) ?? { duo: 0, regular: 0, total: 0 };
    const ticket = record.ticket_type;
    // A member brought as a +1 counts on their own row once they accept; a guest from
    // outside the club has no row of their own and is counted here, on the buyer's.
    const bringsGuest =
      ticket === "duo" && !record.duo_partner_user_id && Boolean(record.duo_partner_name);

    counts.set(eventId, {
      duo: taken.duo + (ticket === "duo" ? 1 : 0),
      regular: taken.regular + (ticket === "regular" ? 1 : 0),
      total: taken.total + (bringsGuest ? 2 : 1),
    });
  }

  return counts;
}

/**
 * Sign-ups of these statuses, with the name the desk knows each player by.
 *
 * The embed names its foreign key: several columns here point at client_bot_users, and
 * `user_id` is the account whose sign-up this is.
 */
async function listSignupsByStatus(
  supabase: SupabaseClient,
  eventId: string,
  statuses: readonly EventSignupStatus[],
): Promise<EventSignupWithPlayer[]> {
  const { data, error } = await supabase
    .from("event_signups")
    .select(`${SIGNUP_COLUMNS}, client_bot_users!user_id(display_name, username)`)
    .eq("event_id", eventId)
    .in("status", statuses)
    .order("created_at");

  if (error) throw error;

  return (data ?? []).map((row) => {
    const record = row as Record<string, unknown>;
    // PostgREST returns the embedded row as an object for a to-one relation, but older
    // versions hand back a single-element array — accept both.
    const embedded = record.client_bot_users;
    const player = (Array.isArray(embedded) ? embedded[0] : embedded) as
      | { display_name?: string | null; username?: string | null }
      | undefined;

    return {
      ...mapSignupRow(record),
      displayName: player?.display_name ?? null,
      username: player?.username ?? null,
    };
  });
}

/**
 * Everyone the desk works through: those holding a seat, and those whose seat was given
 * away to the queue. A no-show takes no place any more, but the desk still has to see
 * what became of them — they may walk in an hour late asking where their ticket went.
 */
export async function listEventSignups(
  supabase: SupabaseClient,
  eventId: string,
): Promise<EventSignupWithPlayer[]> {
  return listSignupsByStatus(supabase, eventId, [...SEAT_TAKING_STATUSES, "no_show"]);
}

/** A player's own sign-ups joined with the event, for the history on their profile. */
export async function getUserSignupsWithEvents(
  supabase: SupabaseClient,
  userId: string,
): Promise<Array<{ event: TournamentEvent; status: EventSignup["status"] }>> {
  const { data, error } = await supabase
    .from("event_signups")
    .select(`id, status, tournament_events(${EVENT_COLUMNS})`)
    .eq("user_id", userId)
    .in("status", SEAT_TAKING_STATUSES);

  if (error) throw error;

  return (data ?? []).flatMap((row) => {
    const record = row as unknown as Record<string, unknown>;
    const embedded = record.tournament_events;
    const eventRow = (Array.isArray(embedded) ? embedded[0] : embedded) as
      | Record<string, unknown>
      | undefined;

    if (!eventRow) return [];

    return [{
      event: mapEventRow(eventRow),
      status: (record.status as EventSignup["status"]) ?? "signed_up",
    }];
  });
}

export async function getUserSignups(
  supabase: SupabaseClient,
  userId: string,
): Promise<EventSignup[]> {
  const { data, error } = await supabase
    .from("event_signups")
    .select(SIGNUP_COLUMNS)
    .eq("user_id", userId)
    .neq("status", "cancelled");

  if (error) throw error;

  return (data ?? []).map((row) => mapSignupRow(row as Record<string, unknown>));
}

/**
 * Who is standing in line for a sold-out poster, oldest first.
 *
 * The place in line remembers which ticket they wanted, so a freed "1+1" reaches the
 * players waiting for one and leaves the rest alone.
 */
/** The queue, in the order it formed — with names, because the desk reads it too. */
export async function listEventWaitlist(
  supabase: SupabaseClient,
  eventId: string,
): Promise<EventSignupWithPlayer[]> {
  return listSignupsByStatus(supabase, eventId, ["waitlist"]);
}
