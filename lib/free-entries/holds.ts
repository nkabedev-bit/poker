import "server-only";

import type { SupabaseClient } from "@supabase/supabase-js";
import { isEventEntryWaived, isEventOpenForSeating, mapEventRow } from "@/lib/events/types";

/** A pass written down against a game the player has not played yet. */
export type PassHold = { eventId: string; startsAt: string; title: string };

/**
 * The sign-ups whose pass is still promised: a ticket the player holds and has not used.
 * A seated player has spent theirs, and a cancelled or given-away sign-up promises
 * nothing. claim_event_signup counts the same statuses — keep the two in step.
 */
const PASS_HOLDING_STATUSES = ["signed_up", "reserved"] as const;

/**
 * The passes a player has already promised to games still ahead of them, soonest first.
 *
 * A pass is only spent at the door, so signing up merely writes down which one the player
 * will pay with — and nothing stopped them writing their single pass down for three
 * evenings at once. A sign-up keeps its pass while its evening can still be played:
 * cancelling, being given away as a no-show, or the night simply ending without them
 * hands it back, with nobody having to remember to return it.
 */
export async function loadPassHolds(
  supabase: SupabaseClient,
  account: { id: string; gender?: unknown },
  now: Date = new Date(),
  type: "regular" | "discount" = "regular",
): Promise<PassHold[]> {
  const { data, error } = await supabase
    .from("event_signups")
    .select("use_pass, tournament_events(id, title, starts_at, late_entry_until, buy_in, free_entry_for_women, free_pass_excluded)")
    .eq("user_id", account.id)
    .in("status", PASS_HOLDING_STATUSES)
    .eq("use_pass", type);

  if (error) throw error;

  return (data ?? [])
    .flatMap((row) => {
      const record = row as Record<string, unknown>;
      // PostgREST hands a to-one embed back as an object, older versions as an array.
      const embedded = record.tournament_events;
      const eventRow = (Array.isArray(embedded) ? embedded[0] : embedded) as
        | Record<string, unknown>
        | undefined;
      if (!eventRow) return [];

      const event = mapEventRow(eventRow);
      if (type === "discount" && event.freePassExcluded) return [];
      if (isEventEntryWaived(event, account.gender) || !isEventOpenForSeating(event, now)) return [];

      const hold: PassHold = {
        eventId: event.id,
        startsAt: event.startsAt,
        title: event.title,
      };
      return [hold];
    })
    .sort((a, b) => new Date(a.startsAt).getTime() - new Date(b.startsAt).getTime());
}

export async function loadEntryDiscounts(
  supabase: SupabaseClient,
  account: { id: string; gender?: unknown; entry_discounts?: number | null },
  now: Date,
  exceptEventId?: string,
) {
  const total = Number(account.entry_discounts ?? 0);
  if (total <= 0) return { discounts: 0, discountHeldFor: [] as PassHold[] };

  const holds = await loadPassHolds(supabase, account, now, "discount");
  const discountHeldFor = holds.filter((hold) => hold.eventId !== exceptEventId);
  return { discounts: Math.max(0, total - discountHeldFor.length), discountHeldFor };
}

/**
 * The passes a player can still choose: what the account holds, less those already
 * promised to other games — and which games those are, so the screen can say where a
 * pass went instead of simply losing it.
 *
 * The game being signed up for is left out, so sending a sign-up again never trips over
 * the pass it is already holding.
 */
export function countFreePasses(
  account: { free_entries?: number | null },
  holds: PassHold[],
  exceptEventId?: string,
) {
  const heldFor = holds.filter((hold) => hold.eventId !== exceptEventId);

  return {
    heldFor,
    regular: Math.max(0, Number(account.free_entries ?? 0) - heldFor.length),
  };
}
